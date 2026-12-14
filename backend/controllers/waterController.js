const { executeQuery, withTransaction, sql } = require('../config/db');
const ApiError = require('../utils/apiError');
const { logAudit } = require('../utils/auditLogger');
const { parsePagination, paginatedResponse } = require('../utils/queryPagination');
const { getSaltpanScopeFilter, hasSaltpanAccess } = require('../middleware/rbac');
const { calculateWaterBalance } = require('../utils/calculations');

async function listWaterEntries(req, res, next) {
  try {
    const { page, limit, offset } = parsePagination(req.query);
    const scope = getSaltpanScopeFilter(req.user, 'ISNULL(we.SaltpanId, 0)');
    const conds = [req.user.role === 'SUPERVISOR' ? `(we.SaltpanId IS NULL OR ${scope.clause})` : '1=1'];
    const params = [
      { name: 'Offset', type: sql.Int, value: offset },
      { name: 'Limit', type: sql.Int, value: limit },
    ];
    if (req.query.saltpanId) {
      conds.push('we.SaltpanId = @SaltpanId');
      params.push({ name: 'SaltpanId', type: sql.Int, value: parseInt(req.query.saltpanId, 10) });
    }
    if (req.query.reservoirId) {
      conds.push('we.ReservoirId = @ReservoirId');
      params.push({ name: 'ReservoirId', type: sql.Int, value: parseInt(req.query.reservoirId, 10) });
    }
    if (req.query.startDate) {
      conds.push('we.EntryDate >= @StartDate');
      params.push({ name: 'StartDate', type: sql.Date, value: req.query.startDate });
    }
    if (req.query.endDate) {
      conds.push('we.EntryDate <= @EndDate');
      params.push({ name: 'EndDate', type: sql.Date, value: req.query.endDate });
    }

    const whereSql = conds.join(' AND ');
    const countRes = await executeQuery(`SELECT COUNT(*) AS Total FROM dbo.DailyWaterEntries we WHERE ${whereSql}`, params);
    const rowsRes = await executeQuery(
      `SELECT we.*, r.ReservoirCode, r.ReservoirName,
              s.Location, s.PanNumber, s.PanName, s.WaterSupplyDone, s.WaterSuppliedDate, s.ExpectedHarvestDate,
              u.FullName AS RecordedByName
       FROM dbo.DailyWaterEntries we
       LEFT JOIN dbo.Reservoirs r ON r.ReservoirId = we.ReservoirId
       LEFT JOIN dbo.Saltpans s ON s.SaltpanId = we.SaltpanId
       INNER JOIN dbo.Users u ON u.UserId = we.RecordedBy
       WHERE ${whereSql}
       ORDER BY we.EntryDate DESC, we.WaterEntryId DESC
       OFFSET @Offset ROWS FETCH NEXT @Limit ROWS ONLY`,
      params
    );
    res.json(paginatedResponse(rowsRes.recordset, countRes.recordset[0].Total, page, limit));
  } catch (err) {
    next(err);
  }
}

async function createWaterEntry(req, res, next) {
  try {
    const b = req.body;
    if (b.saltpanId && !hasSaltpanAccess(req.user, b.saltpanId)) {
      throw new ApiError(403, 'You do not have access to this saltpan');
    }

    const created = await withTransaction(async (tx, s) => {
      if (b.idempotencyKey) {
        const dup = await new s.Request(tx)
          .input('Key', s.NVarChar(80), b.idempotencyKey)
          .query(`SELECT * FROM dbo.DailyWaterEntries WHERE IdempotencyKey = @Key`);
        if (dup.recordset[0]) return dup.recordset[0];
      }

      const dupWater = await new s.Request(tx)
        .input('EntryDate', s.Date, b.entryDate)
        .input('ReservoirId', s.Int, b.reservoirId || 0)
        .input('SaltpanId', s.Int, b.saltpanId || 0)
        .query(`
          SELECT TOP 1 WaterEntryId FROM dbo.DailyWaterEntries
          WHERE EntryDate = @EntryDate AND ISNULL(ReservoirId, 0) = @ReservoirId AND ISNULL(SaltpanId, 0) = @SaltpanId AND Status <> 'REJECTED'
        `);
      if (dupWater.recordset[0]) {
        throw new ApiError(409, `Duplicate entry blocked: Water entry already recorded for ${b.entryDate}`);
      }

      let opening = b.openingBalanceKL;
      if (opening === undefined || opening === null) {
        if (b.reservoirId) {
          const r = await new s.Request(tx).input('Id', s.Int, b.reservoirId).query(`SELECT CurrentVolumeKL FROM dbo.Reservoirs WITH (UPDLOCK) WHERE ReservoirId = @Id`);
          if (!r.recordset[0]) throw new ApiError(404, 'Reservoir not found');
          opening = Number(r.recordset[0].CurrentVolumeKL);
        } else {
          const p = await new s.Request(tx).input('Id', s.Int, b.saltpanId).query(`SELECT CurrentWaterVolKL FROM dbo.Saltpans WITH (UPDLOCK) WHERE SaltpanId = @Id`);
          if (!p.recordset[0]) throw new ApiError(404, 'Saltpan not found');
          opening = Number(p.recordset[0].CurrentWaterVolKL);
        }
      }

      const closing = calculateWaterBalance({
        opening,
        intake: b.intakeKL,
        outflow: b.outflowKL,
        losses: b.lossKL,
      });

      if (closing < 0) {
        throw new ApiError(400, `Closing water balance cannot be negative (calculated: ${closing} KL)`);
      }

      const ins = await new s.Request(tx)
        .input('EntryDate', s.Date, b.entryDate)
        .input('ReservoirId', s.Int, b.reservoirId || null)
        .input('SaltpanId', s.Int, b.saltpanId || null)
        .input('OpeningBalanceKL', s.Decimal(14, 2), opening)
        .input('IntakeKL', s.Decimal(14, 2), b.intakeKL)
        .input('OutflowKL', s.Decimal(14, 2), b.outflowKL)
        .input('LossKL', s.Decimal(14, 2), b.lossKL)
        .input('ClosingBalanceKL', s.Decimal(14, 2), closing)
        .input('WaterLevelCm', s.Decimal(10, 2), b.waterLevelCm)
        .input('RecordedBy', s.Int, req.user.userId)
        .input('Remarks', s.NVarChar(400), b.remarks || null)
        .input('Status', s.NVarChar(30), req.user.role === 'SUPERVISOR' ? 'SUBMITTED' : 'APPROVED')
        .input('IdempotencyKey', s.NVarChar(80), b.idempotencyKey || null)
        .query(`
          INSERT INTO dbo.DailyWaterEntries
            (EntryDate, ReservoirId, SaltpanId, OpeningBalanceKL, IntakeKL, OutflowKL, LossKL, ClosingBalanceKL, WaterLevelCm, RecordedBy, Remarks, Status, IdempotencyKey)
          OUTPUT INSERTED.*
          VALUES
            (@EntryDate, @ReservoirId, @SaltpanId, @OpeningBalanceKL, @IntakeKL, @OutflowKL, @LossKL, @ClosingBalanceKL, @WaterLevelCm, @RecordedBy, @Remarks, @Status, @IdempotencyKey)
        `);

      // Update live volume & water level on Reservoir or Saltpan
      if (b.reservoirId) {
        await new s.Request(tx)
          .input('Id', s.Int, b.reservoirId)
          .input('Vol', s.Decimal(14, 2), closing)
          .input('Level', s.Decimal(10, 2), b.waterLevelCm)
          .query(`UPDATE dbo.Reservoirs SET CurrentVolumeKL = @Vol, CurrentWaterLevelCm = @Level, UpdatedAt = SYSUTCDATETIME() WHERE ReservoirId = @Id`);
      } else if (b.saltpanId) {
        await new s.Request(tx)
          .input('Id', s.Int, b.saltpanId)
          .input('Vol', s.Decimal(14, 2), closing)
          .input('Level', s.Decimal(10, 2), b.waterLevelCm)
          .query(`UPDATE dbo.Saltpans SET CurrentWaterVolKL = @Vol, CurrentWaterLevelCm = @Level, UpdatedAt = SYSUTCDATETIME() WHERE SaltpanId = @Id`);
      }

      await logAudit({
        transaction: tx,
        userId: req.user.userId,
        username: req.user.username,
        action: 'CREATE',
        module: 'DailyWaterEntries',
        recordId: ins.recordset[0].WaterEntryId,
        newValue: ins.recordset[0],
        ipAddress: req.clientIp,
      });

      return ins.recordset[0];
    });

    res.status(201).json({ success: true, data: created });
  } catch (err) {
    next(err);
  }
}

async function listWaterTransfers(req, res, next) {
  try {
    const { page, limit, offset } = parsePagination(req.query);
    const scope = getSaltpanScopeFilter(req.user, 'wt.DestinationSaltpanId');
    const conds = [req.user.role === 'SUPERVISOR' ? `(${scope.clause} OR wt.SourceSaltpanId IN (${scope.ids.join(',') || '0'}))` : '1=1'];
    const params = [
      { name: 'Offset', type: sql.Int, value: offset },
      { name: 'Limit', type: sql.Int, value: limit },
    ];
    if (req.query.startDate) {
      conds.push('CAST(wt.TransferDateTime AS DATE) >= @StartDate');
      params.push({ name: 'StartDate', type: sql.Date, value: req.query.startDate });
    }
    if (req.query.endDate) {
      conds.push('CAST(wt.TransferDateTime AS DATE) <= @EndDate');
      params.push({ name: 'EndDate', type: sql.Date, value: req.query.endDate });
    }

    const whereSql = conds.join(' AND ');
    const countRes = await executeQuery(`SELECT COUNT(*) AS Total FROM dbo.WaterTransfers wt WHERE ${whereSql}`, params);
    const rowsRes = await executeQuery(
      `SELECT wt.*,
              sr.ReservoirCode AS SourceReservoirCode, sr.ReservoirName AS SourceReservoirName,
              sp.PanNumber AS SourcePanNumber, sp.PanName AS SourcePanName,
              dp.PanNumber AS DestinationPanNumber, dp.PanName AS DestinationPanName,
              u.FullName AS RecordedByName
       FROM dbo.WaterTransfers wt
       LEFT JOIN dbo.Reservoirs sr ON sr.ReservoirId = wt.SourceReservoirId
       LEFT JOIN dbo.Saltpans sp ON sp.SaltpanId = wt.SourceSaltpanId
       INNER JOIN dbo.Saltpans dp ON dp.SaltpanId = wt.DestinationSaltpanId
       INNER JOIN dbo.Users u ON u.UserId = wt.RecordedBy
       WHERE ${whereSql}
       ORDER BY wt.TransferDateTime DESC
       OFFSET @Offset ROWS FETCH NEXT @Limit ROWS ONLY`,
      params
    );
    res.json(paginatedResponse(rowsRes.recordset, countRes.recordset[0].Total, page, limit));
  } catch (err) {
    next(err);
  }
}

/**
 * Record one atomic water transfer transaction (Source -> Destination) without counting internal transfers as new intake.
 */
async function createWaterTransfer(req, res, next) {
  try {
    const b = req.body;
    if (!hasSaltpanAccess(req.user, b.destinationSaltpanId)) {
      throw new ApiError(403, 'You do not have access to destination saltpan');
    }

    const created = await withTransaction(async (tx, s) => {
      if (b.idempotencyKey) {
        const dup = await new s.Request(tx)
          .input('Key', s.NVarChar(80), b.idempotencyKey)
          .query(`SELECT * FROM dbo.WaterTransfers WHERE IdempotencyKey = @Key`);
        if (dup.recordset[0]) return dup.recordset[0];
      }

      const qty = Number(b.transferQuantityKL);
      const loss = Number(b.lossKL || 0);
      const totalDeduction = qty + loss;
      const transferDate = (b.transferDateTime ? new Date(b.transferDateTime) : new Date()).toISOString().slice(0, 10);

      const dupTf = await new s.Request(tx)
        .input('TDate', s.Date, transferDate)
        .input('SourceType', s.NVarChar(20), b.sourceType)
        .input('SrcRes', s.Int, b.sourceReservoirId || 0)
        .input('SrcPan', s.Int, b.sourceSaltpanId || 0)
        .input('DstPan', s.Int, b.destinationSaltpanId)
        .input('Qty', s.Decimal(14, 2), qty)
        .query(`
          SELECT TOP 1 TransferId FROM dbo.WaterTransfers
          WHERE CAST(TransferDateTime AS DATE) = @TDate
            AND SourceType = @SourceType
            AND ISNULL(SourceReservoirId, 0) = @SrcRes
            AND ISNULL(SourceSaltpanId, 0) = @SrcPan
            AND DestinationSaltpanId = @DstPan
            AND TransferQuantityKL = @Qty
            AND Status <> 'REJECTED'
        `);
      if (dupTf.recordset[0]) {
        throw new ApiError(409, 'Duplicate entry blocked: Identical water transfer already recorded today');
      }

      // Lock & validate source balance
      if (b.sourceType === 'RESERVOIR') {
        const srcRes = await new s.Request(tx)
          .input('Id', s.Int, b.sourceReservoirId)
          .query(`SELECT ReservoirId, ReservoirName, CurrentVolumeKL FROM dbo.Reservoirs WITH (UPDLOCK, HOLDLOCK) WHERE ReservoirId = @Id`);
        const src = srcRes.recordset[0];
        if (!src) throw new ApiError(404, 'Source reservoir not found');
        if (Number(src.CurrentVolumeKL) < totalDeduction) {
          throw new ApiError(400, `Insufficient water in ${src.ReservoirName}. Available: ${src.CurrentVolumeKL} KL, required: ${totalDeduction} KL.`);
        }
        await new s.Request(tx)
          .input('Id', s.Int, b.sourceReservoirId)
          .input('NewVol', s.Decimal(14, 2), Number(src.CurrentVolumeKL) - totalDeduction)
          .query(`UPDATE dbo.Reservoirs SET CurrentVolumeKL = @NewVol, UpdatedAt = SYSUTCDATETIME() WHERE ReservoirId = @Id`);
      } else {
        const srcPan = await new s.Request(tx)
          .input('Id', s.Int, b.sourceSaltpanId)
          .query(`SELECT SaltpanId, PanNumber, CurrentWaterVolKL FROM dbo.Saltpans WITH (UPDLOCK, HOLDLOCK) WHERE SaltpanId = @Id`);
        const src = srcPan.recordset[0];
        if (!src) throw new ApiError(404, 'Source saltpan not found');
        if (Number(src.CurrentWaterVolKL) < totalDeduction) {
          throw new ApiError(400, `Insufficient water in ${src.PanNumber}. Available: ${src.CurrentWaterVolKL} KL, required: ${totalDeduction} KL.`);
        }
        await new s.Request(tx)
          .input('Id', s.Int, b.sourceSaltpanId)
          .input('NewVol', s.Decimal(14, 2), Number(src.CurrentWaterVolKL) - totalDeduction)
          .query(`UPDATE dbo.Saltpans SET CurrentWaterVolKL = @NewVol, UpdatedAt = SYSUTCDATETIME() WHERE SaltpanId = @Id`);
      }

      // Lock & credit destination pan
      const dstRes = await new s.Request(tx)
        .input('Id', s.Int, b.destinationSaltpanId)
        .query(`SELECT SaltpanId, PanNumber, CurrentWaterVolKL, CurrentWaterLevelCm FROM dbo.Saltpans WITH (UPDLOCK, HOLDLOCK) WHERE SaltpanId = @Id`);
      const dst = dstRes.recordset[0];
      if (!dst) throw new ApiError(404, 'Destination saltpan not found');

      const nextDstVol = Number(dst.CurrentWaterVolKL) + qty;
      const nextDstLevel = b.waterLevelAfterCm !== undefined && b.waterLevelAfterCm !== null
        ? Number(b.waterLevelAfterCm)
        : Number(dst.CurrentWaterLevelCm);

      await new s.Request(tx)
        .input('Id', s.Int, b.destinationSaltpanId)
        .input('NewVol', s.Decimal(14, 2), nextDstVol)
        .input('NewLevel', s.Decimal(10, 2), nextDstLevel)
        .query(`UPDATE dbo.Saltpans SET CurrentWaterVolKL = @NewVol, CurrentWaterLevelCm = @NewLevel, UpdatedAt = SYSUTCDATETIME() WHERE SaltpanId = @Id`);

      const transferDt = b.transferDateTime ? new Date(b.transferDateTime) : new Date();
      const ins = await new s.Request(tx)
        .input('TransferDateTime', s.DateTime2(3), transferDt)
        .input('SourceType', s.NVarChar(20), b.sourceType)
        .input('SourceReservoirId', s.Int, b.sourceType === 'RESERVOIR' ? b.sourceReservoirId : null)
        .input('SourceSaltpanId', s.Int, b.sourceType === 'SALTPAN' ? b.sourceSaltpanId : null)
        .input('DestinationSaltpanId', s.Int, b.destinationSaltpanId)
        .input('TransferQuantityKL', s.Decimal(14, 2), qty)
        .input('LossKL', s.Decimal(14, 2), loss)
        .input('WaterLevelAfterCm', s.Decimal(10, 2), b.waterLevelAfterCm ?? null)
        .input('RecordedBy', s.Int, req.user.userId)
        .input('Remarks', s.NVarChar(400), b.remarks || null)
        .input('IdempotencyKey', s.NVarChar(80), b.idempotencyKey || null)
        .query(`
          INSERT INTO dbo.WaterTransfers
            (TransferDateTime, SourceType, SourceReservoirId, SourceSaltpanId, DestinationSaltpanId, TransferQuantityKL, LossKL, WaterLevelAfterCm, RecordedBy, Remarks, Status, IdempotencyKey)
          OUTPUT INSERTED.*
          VALUES
            (@TransferDateTime, @SourceType, @SourceReservoirId, @SourceSaltpanId, @DestinationSaltpanId, @TransferQuantityKL, @LossKL, @WaterLevelAfterCm, @RecordedBy, @Remarks, 'APPROVED', @IdempotencyKey)
        `);

      await logAudit({
        transaction: tx,
        userId: req.user.userId,
        username: req.user.username,
        action: 'WATER_TRANSFER',
        module: 'WaterTransfers',
        recordId: ins.recordset[0].TransferId,
        newValue: ins.recordset[0],
        ipAddress: req.clientIp,
      });

      return ins.recordset[0];
    });

    res.status(201).json({ success: true, data: created });
  } catch (err) {
    next(err);
  }
}

async function getWaterBalances(req, res, next) {
  try {
    const today = new Date().toISOString().slice(0, 10);
    const monthStart = `${today.slice(0, 8)}01`;
    const startDate = req.query.startDate || monthStart;
    const endDate = req.query.endDate || today;
    const saltpanId = req.query.saltpanId ? parseInt(req.query.saltpanId, 10) : null;

    const panRes = await executeQuery(
      `EXEC dbo.sp_GetWaterBalanceSummary @StartDate = @StartDate, @EndDate = @EndDate, @SaltpanId = @SaltpanId`,
      [
        { name: 'StartDate', type: sql.Date, value: startDate },
        { name: 'EndDate', type: sql.Date, value: endDate },
        { name: 'SaltpanId', type: sql.Int, value: saltpanId },
      ]
    );

    const resRes = await executeQuery(
      `SELECT r.ReservoirId, r.ReservoirCode, r.ReservoirName, r.CapacityKL, r.CurrentWaterLevelCm, r.CurrentVolumeKL,
              ISNULL(we.TotalIntakeKL, 0) AS PeriodIntakeKL,
              ISNULL(we.TotalLossKL, 0) AS PeriodLossKL,
              ISNULL(wt.TransferredToPansKL, 0) AS PeriodOutflowToPansKL
       FROM dbo.Reservoirs r
       LEFT JOIN (
         SELECT ReservoirId, SUM(IntakeKL) AS TotalIntakeKL, SUM(LossKL) AS TotalLossKL
         FROM dbo.DailyWaterEntries
         WHERE EntryDate BETWEEN @StartDate AND @EndDate AND ReservoirId IS NOT NULL AND Status <> 'REJECTED'
         GROUP BY ReservoirId
       ) we ON we.ReservoirId = r.ReservoirId
       LEFT JOIN (
         SELECT SourceReservoirId, SUM(TransferQuantityKL) AS TransferredToPansKL
         FROM dbo.WaterTransfers
         WHERE CAST(TransferDateTime AS DATE) BETWEEN @StartDate AND @EndDate AND SourceReservoirId IS NOT NULL AND Status <> 'REJECTED'
         GROUP BY SourceReservoirId
       ) wt ON wt.SourceReservoirId = r.ReservoirId
       WHERE r.IsActive = 1
       ORDER BY r.ReservoirCode`,
      [
        { name: 'StartDate', type: sql.Date, value: startDate },
        { name: 'EndDate', type: sql.Date, value: endDate },
      ]
    );

    let pans = panRes.recordset;
    const isSup = req.user.role === 'SUPERVISOR';
    const supPanIds = (req.user.assignedSaltpanIds || []).map((id) => Number(id)).filter((n) => !Number.isNaN(n));
    if (isSup) {
      pans = pans.filter((p) => supPanIds.includes(p.SaltpanId));
    }

    const supClauseWater = isSup
      ? (supPanIds.length > 0 ? `SaltpanId IN (${supPanIds.join(',')})` : '1=0')
      : '1=1';
    const supClauseTransfer = isSup
      ? (supPanIds.length > 0 ? `DestinationSaltpanId IN (${supPanIds.join(',')})` : '1=0')
      : '1=1';

    const suppliedAggRes = await executeQuery(
      `SELECT
         ISNULL((SELECT SUM(IntakeKL) FROM dbo.DailyWaterEntries WHERE Status <> 'REJECTED' AND ${supClauseWater} AND EntryDate = @Today), 0)
         + ISNULL((SELECT SUM(TransferQuantityKL) FROM dbo.WaterTransfers WHERE Status <> 'REJECTED' AND SourceType = 'RESERVOIR' AND ${supClauseTransfer} AND CAST(TransferDateTime AS DATE) = @Today), 0) AS DailyKL,
         ISNULL((SELECT SUM(IntakeKL) FROM dbo.DailyWaterEntries WHERE Status <> 'REJECTED' AND ${supClauseWater} AND EntryDate BETWEEN DATEADD(DAY, -6, @Today) AND @Today), 0)
         + ISNULL((SELECT SUM(TransferQuantityKL) FROM dbo.WaterTransfers WHERE Status <> 'REJECTED' AND SourceType = 'RESERVOIR' AND ${supClauseTransfer} AND CAST(TransferDateTime AS DATE) BETWEEN DATEADD(DAY, -6, @Today) AND @Today), 0) AS WeeklyKL,
         ISNULL((SELECT SUM(IntakeKL) FROM dbo.DailyWaterEntries WHERE Status <> 'REJECTED' AND ${supClauseWater} AND YEAR(EntryDate) = YEAR(@Today) AND MONTH(EntryDate) = MONTH(@Today)), 0)
         + ISNULL((SELECT SUM(TransferQuantityKL) FROM dbo.WaterTransfers WHERE Status <> 'REJECTED' AND SourceType = 'RESERVOIR' AND ${supClauseTransfer} AND YEAR(TransferDateTime) = YEAR(@Today) AND MONTH(TransferDateTime) = MONTH(@Today)), 0) AS MonthlyKL,
         ISNULL((SELECT SUM(IntakeKL) FROM dbo.DailyWaterEntries WHERE Status <> 'REJECTED' AND ${supClauseWater} AND YEAR(EntryDate) = YEAR(@Today)), 0)
         + ISNULL((SELECT SUM(TransferQuantityKL) FROM dbo.WaterTransfers WHERE Status <> 'REJECTED' AND SourceType = 'RESERVOIR' AND ${supClauseTransfer} AND YEAR(TransferDateTime) = YEAR(@Today)), 0) AS YearlyKL`,
      [{ name: 'Today', type: sql.Date, value: today }]
    );

    const panSuppliedRes = await executeQuery(
      `SELECT s.SaltpanId, s.Location, s.PanNumber, s.PanName,
              ISNULL(dwe.DailyKL, 0) + ISNULL(wt.DailyKL, 0) AS DailyKL,
              ISNULL(dwe.WeeklyKL, 0) + ISNULL(wt.WeeklyKL, 0) AS WeeklyKL,
              ISNULL(dwe.MonthlyKL, 0) + ISNULL(wt.MonthlyKL, 0) AS MonthlyKL,
              ISNULL(dwe.YearlyKL, 0) + ISNULL(wt.YearlyKL, 0) AS YearlyKL
       FROM dbo.Saltpans s
       OUTER APPLY (
         SELECT
           SUM(CASE WHEN EntryDate = @Today THEN IntakeKL ELSE 0 END) AS DailyKL,
           SUM(CASE WHEN EntryDate BETWEEN DATEADD(DAY, -6, @Today) AND @Today THEN IntakeKL ELSE 0 END) AS WeeklyKL,
           SUM(CASE WHEN YEAR(EntryDate) = YEAR(@Today) AND MONTH(EntryDate) = MONTH(@Today) THEN IntakeKL ELSE 0 END) AS MonthlyKL,
           SUM(CASE WHEN YEAR(EntryDate) = YEAR(@Today) THEN IntakeKL ELSE 0 END) AS YearlyKL
         FROM dbo.DailyWaterEntries
         WHERE SaltpanId = s.SaltpanId AND Status <> 'REJECTED'
       ) dwe
       OUTER APPLY (
         SELECT
           SUM(CASE WHEN CAST(TransferDateTime AS DATE) = @Today THEN TransferQuantityKL ELSE 0 END) AS DailyKL,
           SUM(CASE WHEN CAST(TransferDateTime AS DATE) BETWEEN DATEADD(DAY, -6, @Today) AND @Today THEN TransferQuantityKL ELSE 0 END) AS WeeklyKL,
           SUM(CASE WHEN YEAR(TransferDateTime) = YEAR(@Today) AND MONTH(TransferDateTime) = MONTH(@Today) THEN TransferQuantityKL ELSE 0 END) AS MonthlyKL,
           SUM(CASE WHEN YEAR(TransferDateTime) = YEAR(@Today) THEN TransferQuantityKL ELSE 0 END) AS YearlyKL
         FROM dbo.WaterTransfers
         WHERE DestinationSaltpanId = s.SaltpanId AND SourceType = 'RESERVOIR' AND Status <> 'REJECTED'
       ) wt
       WHERE s.IsActive = 1
         AND ${isSup ? (supPanIds.length > 0 ? `s.SaltpanId IN (${supPanIds.join(',')})` : '1=0') : '1=1'}
         AND (ISNULL(dwe.YearlyKL, 0) + ISNULL(wt.YearlyKL, 0) > 0)
       ORDER BY YearlyKL DESC, s.Location, s.PanNumber`,
      [{ name: 'Today', type: sql.Date, value: today }]
    );

    const wSum = suppliedAggRes.recordset[0] || { DailyKL: 0, WeeklyKL: 0, MonthlyKL: 0, YearlyKL: 0 };

    res.json({
      success: true,
      data: {
        startDate,
        endDate,
        reservoirs: resRes.recordset,
        saltpans: pans,
        waterSuppliedSummary: {
          dailyKL: Number(wSum.DailyKL || 0),
          weeklyKL: Number(wSum.WeeklyKL || 0),
          monthlyKL: Number(wSum.MonthlyKL || 0),
          yearlyKL: Number(wSum.YearlyKL || 0),
        },
        panSuppliedReport: panSuppliedRes.recordset,
      },
    });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  listWaterEntries,
  createWaterEntry,
  listWaterTransfers,
  createWaterTransfer,
  getWaterBalances,
};
