const { executeQuery, withTransaction, sql } = require('../config/db');
const ApiError = require('../utils/apiError');
const { logAudit } = require('../utils/auditLogger');
const { createNotification } = require('../utils/notificationHelper');
const { applyStockMovement } = require('../services/stockService');
const { parsePagination, paginatedResponse } = require('../utils/queryPagination');
const { getSaltpanScopeFilter, hasSaltpanAccess } = require('../middleware/rbac');

// ============================================================================
// GYPSUM FORMATION & COLLECTION
// ============================================================================
async function listGypsumEntries(req, res, next) {
  try {
    const { page, limit, offset } = parsePagination(req.query);
    const scope = getSaltpanScopeFilter(req.user, 'ISNULL(g.SaltpanId, 0)');
    const conds = [req.user.role === 'SUPERVISOR' ? `(g.SaltpanId IS NULL OR ${scope.clause})` : '1=1'];
    const params = [
      { name: 'Offset', type: sql.Int, value: offset },
      { name: 'Limit', type: sql.Int, value: limit },
    ];
    if (req.query.saltpanId) {
      conds.push('g.SaltpanId = @SaltpanId');
      params.push({ name: 'SaltpanId', type: sql.Int, value: parseInt(req.query.saltpanId, 10) });
    }
    if (req.query.startDate) {
      conds.push('g.EntryDate >= @StartDate');
      params.push({ name: 'StartDate', type: sql.Date, value: req.query.startDate });
    }
    if (req.query.endDate) {
      conds.push('g.EntryDate <= @EndDate');
      params.push({ name: 'EndDate', type: sql.Date, value: req.query.endDate });
    }
    if (req.query.status) {
      conds.push('g.Status = @Status');
      params.push({ name: 'Status', type: sql.NVarChar(30), value: req.query.status });
    }

    const whereSql = conds.join(' AND ');
    const countRes = await executeQuery(`SELECT COUNT(*) AS Total FROM dbo.GypsumEntries g WHERE ${whereSql}`, params);
    const rowsRes = await executeQuery(
      `SELECT g.*, s.PanNumber, s.PanName, c.Name AS CrystallizerName, u.FullName AS RecordedByName
       FROM dbo.GypsumEntries g
       LEFT JOIN dbo.Saltpans s ON s.SaltpanId = g.SaltpanId
       LEFT JOIN dbo.Crystallizers c ON c.CrystallizerId = g.CrystallizerId
       INNER JOIN dbo.Users u ON u.UserId = g.RecordedBy
       WHERE ${whereSql}
       ORDER BY g.EntryDate DESC, g.GypsumEntryId DESC
       OFFSET @Offset ROWS FETCH NEXT @Limit ROWS ONLY`,
      params
    );
    res.json(paginatedResponse(rowsRes.recordset, countRes.recordset[0].Total, page, limit));
  } catch (err) {
    next(err);
  }
}

async function createGypsumEntry(req, res, next) {
  try {
    const b = req.body;
    if (b.saltpanId && !hasSaltpanAccess(req.user, b.saltpanId)) {
      throw new ApiError(403, 'You do not have access to this saltpan');
    }

    const autoApprove = req.user.role !== 'SUPERVISOR';
    const status = autoApprove ? 'APPROVED' : 'SUBMITTED';

    const created = await withTransaction(async (tx, s) => {
      if (b.idempotencyKey) {
        const dup = await new s.Request(tx)
          .input('Key', s.NVarChar(80), b.idempotencyKey)
          .query(`SELECT * FROM dbo.GypsumEntries WHERE IdempotencyKey = @Key`);
        if (dup.recordset[0]) return dup.recordset[0];
      }

      const dupGyp = await new s.Request(tx)
        .input('EntryDate', s.Date, b.entryDate)
        .input('SaltpanId', s.Int, b.saltpanId || 0)
        .input('CollectionArea', s.NVarChar(120), b.collectionArea || '')
        .query(`
          SELECT TOP 1 GypsumEntryId FROM dbo.GypsumEntries
          WHERE EntryDate = @EntryDate
            AND ISNULL(SaltpanId, 0) = @SaltpanId
            AND ISNULL(CollectionArea, '') = @CollectionArea
            AND Status <> 'REJECTED'
        `);
      if (dupGyp.recordset[0]) {
        throw new ApiError(409, `Duplicate entry blocked: Gypsum entry already recorded for ${b.entryDate}`);
      }

      const ins = await new s.Request(tx)
        .input('EntryDate', s.Date, b.entryDate)
        .input('SaltpanId', s.Int, b.saltpanId || null)
        .input('CrystallizerId', s.Int, b.crystallizerId || null)
        .input('CollectionArea', s.NVarChar(120), b.collectionArea || null)
        .input('FormationQuantityMT', s.Decimal(14, 3), b.formationQuantityMT)
        .input('CollectedQuantityMT', s.Decimal(14, 3), b.collectedQuantityMT)
        .input('QualityGrade', s.NVarChar(40), b.qualityGrade || null)
        .input('RecordedBy', s.Int, req.user.userId)
        .input('Remarks', s.NVarChar(400), b.remarks || null)
        .input('Status', s.NVarChar(30), status)
        .input('IdempotencyKey', s.NVarChar(80), b.idempotencyKey || null)
        .query(`
          INSERT INTO dbo.GypsumEntries
            (EntryDate, SaltpanId, CrystallizerId, CollectionArea, FormationQuantityMT, CollectedQuantityMT, QualityGrade, RecordedBy, Remarks, Status, IdempotencyKey)
          OUTPUT INSERTED.*
          VALUES
            (@EntryDate, @SaltpanId, @CrystallizerId, @CollectionArea, @FormationQuantityMT, @CollectedQuantityMT, @QualityGrade, @RecordedBy, @Remarks, @Status, @IdempotencyKey)
        `);
      const entry = ins.recordset[0];

      if (autoApprove && Number(b.collectedQuantityMT) > 0) {
        const gypProd = await new s.Request(tx).query(`SELECT TOP 1 ProductId FROM dbo.Products WHERE Category = 'GYPSUM' AND IsActive = 1 ORDER BY ProductId`);
        if (gypProd.recordset[0]) {
          await applyStockMovement({
            transaction: tx,
            productId: gypProd.recordset[0].ProductId,
            saltpanId: b.saltpanId || null,
            transactionType: 'GYPSUM_COLLECTION',
            quantityMT: b.collectedQuantityMT,
            referenceType: 'GypsumEntries',
            referenceId: entry.GypsumEntryId,
            reason: `Gypsum collection on ${b.entryDate}`,
            userId: req.user.userId,
            approvedBy: req.user.userId,
          });
        }
      } else if (!autoApprove) {
        const appIns = await new s.Request(tx)
          .input('RecordId', s.Int, entry.GypsumEntryId)
          .input('SaltpanId', s.Int, b.saltpanId || null)
          .input('SubmittedBy', s.Int, req.user.userId)
          .query(`
            INSERT INTO dbo.Approvals (ModuleName, RecordId, SaltpanId, SubmittedBy, CurrentStatus)
            OUTPUT INSERTED.ApprovalId
            VALUES ('GypsumEntries', @RecordId, @SaltpanId, @SubmittedBy, 'SUBMITTED')
          `);
        await new s.Request(tx)
          .input('ApprovalId', s.Int, appIns.recordset[0].ApprovalId)
          .input('ActionBy', s.Int, req.user.userId)
          .query(`INSERT INTO dbo.ApprovalHistory (ApprovalId, Action, FromStatus, ToStatus, ActionBy, Comments) VALUES (@ApprovalId, 'SUBMITTED', 'DRAFT', 'SUBMITTED', @ActionBy, 'Submitted gypsum collection')`);
        await createNotification({
          transaction: tx,
          roleTarget: 'MANAGER',
          title: 'Gypsum Collection Submitted',
          message: `${req.user.fullName} logged ${b.collectedQuantityMT} MT gypsum collection on ${b.entryDate}.`,
          notificationType: 'PENDING_VERIFICATION',
          relatedModule: 'GypsumEntries',
          relatedRecordId: entry.GypsumEntryId,
        });
      }

      await logAudit({
        transaction: tx,
        userId: req.user.userId,
        username: req.user.username,
        action: 'CREATE',
        module: 'GypsumEntries',
        recordId: entry.GypsumEntryId,
        newValue: entry,
        ipAddress: req.clientIp,
      });

      return entry;
    });

    res.status(201).json({ success: true, data: created });
  } catch (err) {
    next(err);
  }
}

// ============================================================================
// SALT PRODUCTION & TARGETS
// ============================================================================
async function listSaltProduction(req, res, next) {
  try {
    const { page, limit, offset } = parsePagination(req.query);
    const scope = getSaltpanScopeFilter(req.user, 'sp.SaltpanId');
    let scopeClause = scope.clause;
    if (req.user?.role === 'SUPERVISOR') {
      const assignedIds = (req.user.assignedSaltpanIds || []).map(Number).filter(Boolean);
      if (assignedIds.length > 0) {
        const csv = assignedIds.join(',');
        scopeClause = `(sp.SaltpanId IN (${csv}) OR sp.SaltpanId IN (SELECT s2.SaltpanId FROM dbo.Saltpans s2 INNER JOIN dbo.LocationPlots lp ON lp.PlotId = s2.PlotId WHERE lp.SaltpanId IN (${csv})))`;
      }
    }
    const conds = [scopeClause];
    const params = [
      { name: 'Offset', type: sql.Int, value: offset },
      { name: 'Limit', type: sql.Int, value: limit },
    ];
    if (req.query.saltpanId) {
      conds.push('sp.SaltpanId = @SaltpanId');
      params.push({ name: 'SaltpanId', type: sql.Int, value: parseInt(req.query.saltpanId, 10) });
    }
    if (req.query.startDate) {
      conds.push('sp.ProductionDate >= @StartDate');
      params.push({ name: 'StartDate', type: sql.Date, value: req.query.startDate });
    }
    if (req.query.endDate) {
      conds.push('sp.ProductionDate <= @EndDate');
      params.push({ name: 'EndDate', type: sql.Date, value: req.query.endDate });
    }
    if (req.query.status) {
      conds.push('sp.Status = @Status');
      params.push({ name: 'Status', type: sql.NVarChar(30), value: req.query.status });
    }

    const whereSql = conds.join(' AND ');
    const countRes = await executeQuery(`SELECT COUNT(*) AS Total FROM dbo.SaltProduction sp WHERE ${whereSql}`, params);
    const rowsRes = await executeQuery(
      `SELECT sp.*, s.PanNumber, s.PanName, c.Name AS CrystallizerName, p.ProductName, p.Unit, u.FullName AS RecordedByName
       FROM dbo.SaltProduction sp
       INNER JOIN dbo.Saltpans s ON s.SaltpanId = sp.SaltpanId
       LEFT JOIN dbo.Crystallizers c ON c.CrystallizerId = sp.CrystallizerId
       INNER JOIN dbo.Products p ON p.ProductId = sp.ProductId
       INNER JOIN dbo.Users u ON u.UserId = sp.RecordedBy
       WHERE ${whereSql}
       ORDER BY sp.ProductionDate DESC, sp.SaltProductionId DESC
       OFFSET @Offset ROWS FETCH NEXT @Limit ROWS ONLY`,
      params
    );
    res.json(paginatedResponse(rowsRes.recordset, countRes.recordset[0].Total, page, limit));
  } catch (err) {
    next(err);
  }
}

async function createSaltProduction(req, res, next) {
  try {
    const b = req.body;
    if (!hasSaltpanAccess(req.user, b.saltpanId)) {
      throw new ApiError(403, 'You do not have access to this saltpan');
    }

    const autoApprove = req.user.role !== 'SUPERVISOR';
    const status = autoApprove ? 'APPROVED' : 'SUBMITTED';

    const created = await withTransaction(async (tx, s) => {
      if (b.idempotencyKey) {
        const dup = await new s.Request(tx)
          .input('Key', s.NVarChar(80), b.idempotencyKey)
          .query(`SELECT * FROM dbo.SaltProduction WHERE IdempotencyKey = @Key`);
        if (dup.recordset[0]) return dup.recordset[0];
      }

      let productId = b.productId;
      if (!productId) {
        const pRes = await new s.Request(tx).query(`SELECT TOP 1 ProductId FROM dbo.Products WHERE Category = 'SALT' AND IsActive = 1 ORDER BY ProductId`);
        if (!pRes.recordset[0]) throw new ApiError(404, 'Salt product not configured');
        productId = pRes.recordset[0].ProductId;
      }

      const dupSalt = await new s.Request(tx)
        .input('ProductionDate', s.Date, b.productionDate)
        .input('SaltpanId', s.Int, b.saltpanId)
        .input('ProductId', s.Int, productId)
        .query(`
          SELECT TOP 1 SaltProductionId FROM dbo.SaltProduction
          WHERE ProductionDate = @ProductionDate AND SaltpanId = @SaltpanId AND ProductId = @ProductId AND Status <> 'REJECTED'
        `);
      if (dupSalt.recordset[0]) {
        throw new ApiError(409, `Duplicate entry blocked: Salt production already recorded for this pan on ${b.productionDate}`);
      }

      const ins = await new s.Request(tx)
        .input('ProductionDate', s.Date, b.productionDate)
        .input('SaltpanId', s.Int, b.saltpanId)
        .input('CrystallizerId', s.Int, b.crystallizerId || null)
        .input('ProductId', s.Int, productId)
        .input('ProductionQuantityMT', s.Decimal(14, 3), b.productionQuantityMT)
        .input('HarvestedQuantityMT', s.Decimal(14, 3), b.harvestedQuantityMT)
        .input('QualityGrade', s.NVarChar(40), b.qualityGrade || null)
        .input('TargetQuantityMT', s.Decimal(14, 3), b.targetQuantityMT ?? null)
        .input('RecordedBy', s.Int, req.user.userId)
        .input('Remarks', s.NVarChar(400), b.remarks || null)
        .input('Status', s.NVarChar(30), status)
        .input('IdempotencyKey', s.NVarChar(80), b.idempotencyKey || null)
        .query(`
          INSERT INTO dbo.SaltProduction
            (ProductionDate, SaltpanId, CrystallizerId, ProductId, ProductionQuantityMT, HarvestedQuantityMT, QualityGrade, TargetQuantityMT, RecordedBy, Remarks, Status, IdempotencyKey)
          OUTPUT INSERTED.*
          VALUES
            (@ProductionDate, @SaltpanId, @CrystallizerId, @ProductId, @ProductionQuantityMT, @HarvestedQuantityMT, @QualityGrade, @TargetQuantityMT, @RecordedBy, @Remarks, @Status, @IdempotencyKey)
        `);
      const entry = ins.recordset[0];

      if (autoApprove && Number(b.productionQuantityMT) > 0) {
        await applyStockMovement({
          transaction: tx,
          productId,
          saltpanId: b.saltpanId,
          transactionType: 'PRODUCTION_RECEIPT',
          quantityMT: b.productionQuantityMT,
          referenceType: 'SaltProduction',
          referenceId: entry.SaltProductionId,
          reason: `Salt production on ${b.productionDate}`,
          userId: req.user.userId,
          approvedBy: req.user.userId,
        });
      } else if (!autoApprove) {
        const appIns = await new s.Request(tx)
          .input('RecordId', s.Int, entry.SaltProductionId)
          .input('SaltpanId', s.Int, b.saltpanId)
          .input('SubmittedBy', s.Int, req.user.userId)
          .query(`
            INSERT INTO dbo.Approvals (ModuleName, RecordId, SaltpanId, SubmittedBy, CurrentStatus)
            OUTPUT INSERTED.ApprovalId
            VALUES ('SaltProduction', @RecordId, @SaltpanId, @SubmittedBy, 'SUBMITTED')
          `);
        await new s.Request(tx)
          .input('ApprovalId', s.Int, appIns.recordset[0].ApprovalId)
          .input('ActionBy', s.Int, req.user.userId)
          .query(`INSERT INTO dbo.ApprovalHistory (ApprovalId, Action, FromStatus, ToStatus, ActionBy, Comments) VALUES (@ApprovalId, 'SUBMITTED', 'DRAFT', 'SUBMITTED', @ActionBy, 'Submitted salt production entry')`);
        await createNotification({
          transaction: tx,
          roleTarget: 'MANAGER',
          title: 'Salt Production Submitted',
          message: `${req.user.fullName} logged ${b.productionQuantityMT} MT salt production on ${b.productionDate}.`,
          notificationType: 'PENDING_VERIFICATION',
          relatedModule: 'SaltProduction',
          relatedRecordId: entry.SaltProductionId,
        });
      }

      await logAudit({
        transaction: tx,
        userId: req.user.userId,
        username: req.user.username,
        action: 'CREATE',
        module: 'SaltProduction',
        recordId: entry.SaltProductionId,
        newValue: entry,
        ipAddress: req.clientIp,
      });

      return entry;
    });

    res.status(201).json({ success: true, data: created });
  } catch (err) {
    next(err);
  }
}

async function listProductionTargets(req, res, next) {
  try {
    const year = parseInt(req.query.year || new Date().getFullYear(), 10);
    const month = req.query.month ? parseInt(req.query.month, 10) : null;
    const conds = ['pt.IsActive = 1', 'pt.TargetYear = @Year'];
    const params = [{ name: 'Year', type: sql.Int, value: year }];
    if (month) {
      conds.push('pt.TargetMonth = @Month');
      params.push({ name: 'Month', type: sql.Int, value: month });
    }
    const r = await executeQuery(
      `SELECT pt.*, s.PanNumber, s.PanName, p.ProductName, p.Category, p.Unit, u.FullName AS SetByName
       FROM dbo.ProductionTargets pt
       LEFT JOIN dbo.Saltpans s ON s.SaltpanId = pt.SaltpanId
       INNER JOIN dbo.Products p ON p.ProductId = pt.ProductId
       INNER JOIN dbo.Users u ON u.UserId = pt.SetBy
       WHERE ${conds.join(' AND ')}
       ORDER BY pt.TargetMonth DESC, s.PanNumber, p.ProductName`,
      params
    );
    res.json({ success: true, data: r.recordset });
  } catch (err) {
    next(err);
  }
}

async function upsertProductionTarget(req, res, next) {
  try {
    const b = req.body;
    const saved = await withTransaction(async (tx, s) => {
      const existing = await new s.Request(tx)
        .input('Year', s.Int, b.targetYear)
        .input('Month', s.Int, b.targetMonth)
        .input('SaltpanId', s.Int, b.saltpanId || null)
        .input('ProductId', s.Int, b.productId)
        .query(`
          SELECT * FROM dbo.ProductionTargets
          WHERE TargetYear = @Year AND TargetMonth = @Month AND ProductId = @ProductId
            AND ((@SaltpanId IS NULL AND SaltpanId IS NULL) OR SaltpanId = @SaltpanId)
        `);

      let resultRow;
      if (existing.recordset[0]) {
        const upd = await new s.Request(tx)
          .input('TargetId', s.Int, existing.recordset[0].TargetId)
          .input('Qty', s.Decimal(14, 3), b.targetQuantityMT)
          .input('SetBy', s.Int, req.user.userId)
          .input('Remarks', s.NVarChar(300), b.remarks || null)
          .query(`
            UPDATE dbo.ProductionTargets
            SET TargetQuantityMT = @Qty, SetBy = @SetBy, Remarks = @Remarks, IsActive = 1, UpdatedAt = SYSUTCDATETIME()
            OUTPUT INSERTED.*
            WHERE TargetId = @TargetId
          `);
        resultRow = upd.recordset[0];
      } else {
        const ins = await new s.Request(tx)
          .input('Year', s.Int, b.targetYear)
          .input('Month', s.Int, b.targetMonth)
          .input('SaltpanId', s.Int, b.saltpanId || null)
          .input('ProductId', s.Int, b.productId)
          .input('Qty', s.Decimal(14, 3), b.targetQuantityMT)
          .input('SetBy', s.Int, req.user.userId)
          .input('Remarks', s.NVarChar(300), b.remarks || null)
          .query(`
            INSERT INTO dbo.ProductionTargets (TargetYear, TargetMonth, SaltpanId, ProductId, TargetQuantityMT, SetBy, Remarks)
            OUTPUT INSERTED.*
            VALUES (@Year, @Month, @SaltpanId, @ProductId, @Qty, @SetBy, @Remarks)
          `);
        resultRow = ins.recordset[0];
      }

      await logAudit({
        transaction: tx,
        userId: req.user.userId,
        username: req.user.username,
        action: existing.recordset[0] ? 'UPDATE' : 'CREATE',
        module: 'ProductionTargets',
        recordId: resultRow.TargetId,
        previousValue: existing.recordset[0] || null,
        newValue: resultRow,
        ipAddress: req.clientIp,
      });

      return resultRow;
    });

    res.status(201).json({ success: true, data: saved });
  } catch (err) {
    next(err);
  }
}

async function getGypsumSummaryReport(req, res, next) {
  try {
    const today = new Date().toISOString().slice(0, 10);
    const scope = getSaltpanScopeFilter(req.user, 'ISNULL(SaltpanId, 0)');
    const isSup = req.user.role === 'SUPERVISOR';
    const scopeCond = isSup ? `(SaltpanId IS NULL OR ${scope.clause})` : '1=1';

    const aggRes = await executeQuery(
      `SELECT
         ISNULL(SUM(CASE WHEN EntryDate = @Today THEN CollectedQuantityMT ELSE 0 END), 0) AS DailyMT,
         ISNULL(SUM(CASE WHEN EntryDate BETWEEN DATEADD(DAY, -6, @Today) AND @Today THEN CollectedQuantityMT ELSE 0 END), 0) AS WeeklyMT,
         ISNULL(SUM(CASE WHEN YEAR(EntryDate) = YEAR(@Today) AND MONTH(EntryDate) = MONTH(@Today) THEN CollectedQuantityMT ELSE 0 END), 0) AS MonthlyMT,
         ISNULL(SUM(CASE WHEN YEAR(EntryDate) = YEAR(@Today) THEN CollectedQuantityMT ELSE 0 END), 0) AS YearlyMT
       FROM dbo.GypsumEntries
       WHERE Status <> 'REJECTED' AND ${scopeCond}`,
      [{ name: 'Today', type: sql.Date, value: today }]
    );

    const panCond = isSup ? scope.clause : '1=1';
    const panRes = await executeQuery(
      `SELECT ISNULL(g.SaltpanId, 0) AS SaltpanId,
              ISNULL(s.Location, ISNULL(g.CollectionArea, 'Common Area')) AS Location,
              ISNULL(s.PanNumber, 'COMMON') AS PanNumber,
              ISNULL(s.PanName, ISNULL(g.CollectionArea, 'Common Collection Yard')) AS PanName,
              ISNULL(SUM(CASE WHEN g.EntryDate = @Today THEN g.CollectedQuantityMT ELSE 0 END), 0) AS DailyMT,
              ISNULL(SUM(CASE WHEN g.EntryDate BETWEEN DATEADD(DAY, -6, @Today) AND @Today THEN g.CollectedQuantityMT ELSE 0 END), 0) AS WeeklyMT,
              ISNULL(SUM(CASE WHEN YEAR(g.EntryDate) = YEAR(@Today) AND MONTH(g.EntryDate) = MONTH(@Today) THEN g.CollectedQuantityMT ELSE 0 END), 0) AS MonthlyMT,
              ISNULL(SUM(CASE WHEN YEAR(g.EntryDate) = YEAR(@Today) THEN g.CollectedQuantityMT ELSE 0 END), 0) AS YearlyMT
       FROM dbo.GypsumEntries g
       LEFT JOIN dbo.Saltpans s ON s.SaltpanId = g.SaltpanId
       WHERE g.Status <> 'REJECTED' AND (${isSup ? `(g.SaltpanId IS NULL OR ${scope.clause.replace(/SaltpanId/g, 'g.SaltpanId')})` : panCond})
       GROUP BY ISNULL(g.SaltpanId, 0), ISNULL(s.Location, ISNULL(g.CollectionArea, 'Common Area')), ISNULL(s.PanNumber, 'COMMON'), ISNULL(s.PanName, ISNULL(g.CollectionArea, 'Common Collection Yard'))
       HAVING SUM(CASE WHEN YEAR(g.EntryDate) = YEAR(@Today) THEN g.CollectedQuantityMT ELSE 0 END) > 0
       ORDER BY YearlyMT DESC, Location, PanNumber`,
      [{ name: 'Today', type: sql.Date, value: today }]
    );

    const sRow = aggRes.recordset[0] || { DailyMT: 0, WeeklyMT: 0, MonthlyMT: 0, YearlyMT: 0 };
    res.json({
      success: true,
      data: {
        gypsumSummary: {
          dailyMT: Number(sRow.DailyMT || 0),
          weeklyMT: Number(sRow.WeeklyMT || 0),
          monthlyMT: Number(sRow.MonthlyMT || 0),
          yearlyMT: Number(sRow.YearlyMT || 0),
        },
        panGypsumReport: panRes.recordset,
      },
    });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  listGypsumEntries,
  createGypsumEntry,
  getGypsumSummaryReport,
  listSaltProduction,
  createSaltProduction,
  listProductionTargets,
  upsertProductionTarget,
};
