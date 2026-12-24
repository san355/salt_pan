const { executeQuery, withTransaction, sql } = require('../config/db');
const ApiError = require('../utils/apiError');
const { logAudit } = require('../utils/auditLogger');
const { applyStockMovement } = require('../services/stockService');
const { getSaltpanScopeFilter, hasSaltpanAccess } = require('../middleware/rbac');
const {
  ensureSaltHarvestSchema,
  getHarvestCycleSettings,
  getCycleDaysForCategory,
  computePanHarvestStatus,
  toIsoDate,
  addDaysIso,
  getLocalTodayIso,
} = require('../services/saltHarvestService');

// GET /api/salt-harvest/config
async function getHarvestConfig(req, res, next) {
  try {
    await ensureSaltHarvestSchema();
    const { saltDays, gypsumDays } = await getHarvestCycleSettings();
    res.json({ success: true, data: { cycleDays: saltDays, saltCycleDays: saltDays, gypsumCycleDays: gypsumDays } });
  } catch (err) {
    next(err);
  }
}

// PUT /api/salt-harvest/config
async function updateHarvestConfig(req, res, next) {
  try {
    await ensureSaltHarvestSchema();
    const saltDays = parseInt(req.body.saltCycleDays ?? req.body.cycleDays, 10);
    const gypsumDays = req.body.gypsumCycleDays != null ? parseInt(req.body.gypsumCycleDays, 10) : null;
    if (!Number.isFinite(saltDays) || saltDays < 1 || saltDays > 3650) {
      throw new ApiError(400, 'Patthy harvesting interval must be between 1 and 3650 days');
    }
    if (gypsumDays !== null && (!Number.isFinite(gypsumDays) || gypsumDays < 1 || gypsumDays > 3650)) {
      throw new ApiError(400, 'Theppam harvesting interval must be between 1 and 3650 days');
    }

    await withTransaction(async (tx, s) => {
      await new s.Request(tx)
        .input('Value', s.NVarChar(50), String(saltDays))
        .input('UpdatedBy', s.Int, req.user.userId)
        .query(`
          IF EXISTS (SELECT 1 FROM dbo.ReportSettings WHERE SettingKey = 'SALT_HARVESTING_PERIOD_DAYS')
            UPDATE dbo.ReportSettings
            SET SettingValue = @Value, UpdatedBy = @UpdatedBy, UpdatedAt = SYSUTCDATETIME()
            WHERE SettingKey = 'SALT_HARVESTING_PERIOD_DAYS';
          ELSE
            INSERT INTO dbo.ReportSettings (SettingKey, SettingValue, Description, UpdatedBy)
            VALUES ('SALT_HARVESTING_PERIOD_DAYS', @Value, 'Patthy salt harvesting period (days)', @UpdatedBy);
        `);

      if (gypsumDays !== null) {
        await new s.Request(tx)
          .input('Value', s.NVarChar(50), String(gypsumDays))
          .input('UpdatedBy', s.Int, req.user.userId)
          .query(`
            IF EXISTS (SELECT 1 FROM dbo.ReportSettings WHERE SettingKey = 'GYPSUM_TAKEN_PERIOD_DAYS')
              UPDATE dbo.ReportSettings
              SET SettingValue = @Value, UpdatedBy = @UpdatedBy, UpdatedAt = SYSUTCDATETIME()
              WHERE SettingKey = 'GYPSUM_TAKEN_PERIOD_DAYS';
            ELSE
              INSERT INTO dbo.ReportSettings (SettingKey, SettingValue, Description, UpdatedBy)
              VALUES ('GYPSUM_TAKEN_PERIOD_DAYS', @Value, 'Theppam gypsum taken period (days)', @UpdatedBy);
          `);
      }

      await new s.Request(tx)
        .input('Days', s.Int, saltDays)
        .query(`
          UPDATE dbo.Saltpans
          SET NextSaltHarvestDueDate = DATEADD(DAY, @Days, LastSaltHarvestDate),
              ExpectedHarvestDate = DATEADD(DAY, @Days, LastSaltHarvestDate),
              UpdatedAt = SYSUTCDATETIME()
          WHERE IsActive = 1 AND PanCategory = 'PATTHY' AND LastSaltHarvestDate IS NOT NULL;
        `);

      if (gypsumDays !== null) {
        await new s.Request(tx)
          .input('Days', s.Int, gypsumDays)
          .query(`
            UPDATE dbo.Saltpans
            SET NextSaltHarvestDueDate = DATEADD(DAY, @Days, LastSaltHarvestDate),
                ExpectedHarvestDate = DATEADD(DAY, @Days, LastSaltHarvestDate),
                UpdatedAt = SYSUTCDATETIME()
            WHERE IsActive = 1 AND PanCategory = 'THEPPAM' AND LastSaltHarvestDate IS NOT NULL;
          `);
      }
    });

    await logAudit({
      userId: req.user.userId,
      username: req.user.username || 'SYSTEM',
      action: 'UPDATE',
      module: 'SaltHarvest',
      recordId: null,
      newValue: { SALT_HARVESTING_PERIOD_DAYS: saltDays, ...(gypsumDays !== null ? { GYPSUM_TAKEN_PERIOD_DAYS: gypsumDays } : {}) },
      ipAddress: req.clientIp || req.ip,
    });

    res.json({
      success: true,
      message: 'Harvesting schedule intervals updated from Settings and active pan due dates recalculated.',
      data: { cycleDays: saltDays, saltCycleDays: saltDays, gypsumCycleDays: gypsumDays },
    });
  } catch (err) {
    next(err);
  }
}

// Helper to fetch scoped pans for schedule/summary
async function fetchScopedPans(user) {
  const scope = getSaltpanScopeFilter(user, 's.SaltpanId');
  const params = scope.params || [];
  const res = await executeQuery(
    `
      SELECT
        s.SaltpanId,
        s.PanNumber,
        s.PanName,
        s.PanCategory,
        COALESCE(lp.LocationCode, s.Location) AS Location,
        s.PlotId,
        s.IsActive,
        s.Status,
        s.OpeningDate,
        s.WaterSuppliedDate,
        s.ExpectedHarvestDate,
        s.LastSaltHarvestDate,
        s.NextSaltHarvestDueDate,
        s.SaltHarvestStatus,
        s.Latitude,
        s.Longitude,
        s.GpsAccuracyM,
        lp.PlotName,
        lp.PlotOrder,
        latest.HarvestedQuantityMT AS LastQuantityMT,
        latest.SupervisorName AS LastSupervisorName
      FROM dbo.Saltpans s
      INNER JOIN dbo.LocationPlots lp ON lp.PlotId = s.PlotId AND lp.IsActive = 1
      OUTER APPLY (
        SELECT TOP 1 c.HarvestedQuantityMT, u.FullName AS SupervisorName
        FROM dbo.SaltHarvestCycles c
        LEFT JOIN dbo.Users u ON u.UserId = c.SupervisorId
        WHERE c.SaltpanId = s.SaltpanId
        ORDER BY c.ActualHarvestDate DESC, c.HarvestCycleId DESC
      ) latest
      WHERE s.PanCategory IN ('PATTHY', 'THEPPAM')
        AND ${scope.clause}
      ORDER BY COALESCE(lp.LocationCode, s.Location), ISNULL(lp.PlotOrder, 999), lp.PlotName, s.PanCategory, s.PanNumber
    `,
    params
  );
  return res.recordset;
}

// GET /api/salt-harvest/summary
async function getHarvestSummary(req, res, next) {
  try {
    await ensureSaltHarvestSchema();
    const todayIso = toIsoDate(req.query.today) || getLocalTodayIso();
    const cycleSettings = await getHarvestCycleSettings();
    const pans = await fetchScopedPans(req.user);

    const counts = {
      cycleDays: cycleSettings.saltDays,
      saltCycleDays: cycleSettings.saltDays,
      gypsumCycleDays: cycleSettings.gypsumDays,
      today: todayIso,
      totalPans: pans.length,
      activePans: 0,
      dueToday: 0,
      upcoming: 0,
      completed: 0,
      overdue: 0,
      inactive: 0,
    };

    for (const p of pans) {
      const calc = computePanHarvestStatus(p, todayIso, cycleSettings);
      if (calc.status === 'INACTIVE') {
        counts.inactive += 1;
      } else {
        counts.activePans += 1;
        if (calc.status === 'DUE_TODAY') counts.dueToday += 1;
        else if (calc.status === 'COMPLETED') counts.completed += 1;
        else if (calc.status === 'OVERDUE') counts.overdue += 1;
        else counts.upcoming += 1;
      }
    }

    res.json({ success: true, data: counts });
  } catch (err) {
    next(err);
  }
}

// GET /api/salt-harvest/schedule
async function getHarvestSchedule(req, res, next) {
  try {
    await ensureSaltHarvestSchema();
    const todayIso = toIsoDate(req.query.today) || getLocalTodayIso();
    const cycleSettings = await getHarvestCycleSettings();
    const pans = await fetchScopedPans(req.user);

    const areaFilter = String(req.query.area || '').trim().toUpperCase();
    const plotFilter = req.query.plotId ? parseInt(req.query.plotId, 10) : null;
    const catFilter = String(req.query.category || '').trim().toUpperCase();
    const statusFilter = String(req.query.status || '').trim().toUpperCase();
    const search = String(req.query.search || '').trim().toLowerCase();

    const areasSet = new Set();
    const plotsMap = new Map();
    const rows = [];
    const summary = {
      totalPans: pans.length,
      activePans: 0,
      dueToday: 0,
      upcoming: 0,
      completed: 0,
      overdue: 0,
      inactive: 0,
    };

    for (const p of pans) {
      const area = p.Location || 'Unassigned';
      areasSet.add(area);
      if (p.PlotId) {
        plotsMap.set(p.PlotId, { plotId: p.PlotId, plotName: p.PlotName || `Plot ${p.PlotId}`, area });
      }

      const calc = computePanHarvestStatus(p, todayIso, cycleSettings);
      if (calc.status === 'INACTIVE') {
        summary.inactive += 1;
      } else {
        summary.activePans += 1;
        if (calc.status === 'DUE_TODAY') summary.dueToday += 1;
        else if (calc.status === 'COMPLETED') summary.completed += 1;
        else if (calc.status === 'OVERDUE') summary.overdue += 1;
        else summary.upcoming += 1;
      }

      if (areaFilter && area.toUpperCase() !== areaFilter) continue;
      if (plotFilter && p.PlotId !== plotFilter) continue;
      if (catFilter && String(p.PanCategory || '').toUpperCase() !== catFilter) continue;
      if (statusFilter && calc.status !== statusFilter) continue;
      if (search) {
        const hay = `${area} ${p.PlotName || ''} ${p.PanCategory || ''} ${p.PanNumber || ''} ${p.PanName || ''}`.toLowerCase();
        if (!hay.includes(search)) continue;
      }

      rows.push({
        saltpanId: p.SaltpanId,
        area,
        plotId: p.PlotId,
        section: p.PlotName || '—',
        pathi: p.PanCategory || 'PATTHY',
        panName: p.PanName || p.PanNumber,
        panNumber: p.PanNumber,
        isActive: Boolean(p.IsActive) && String(p.Status || '').toUpperCase() !== 'INACTIVE',
        lastHarvestDate: calc.lastHarvestDate,
        nextDueDate: calc.nextDueDate,
        daysRemaining: calc.daysRemaining,
        cycleDays: calc.cycleDays,
        status: calc.status,
        lastQuantityMT: p.LastQuantityMT != null ? Number(p.LastQuantityMT) : null,
        lastSupervisorName: p.LastSupervisorName || null,
        latitude: p.Latitude != null ? Number(p.Latitude) : null,
        longitude: p.Longitude != null ? Number(p.Longitude) : null,
        gpsAccuracyM: p.GpsAccuracyM != null ? Number(p.GpsAccuracyM) : null,
      });
    }

    res.json({
      success: true,
      data: {
        cycleDays: cycleSettings.saltDays,
        saltCycleDays: cycleSettings.saltDays,
        gypsumCycleDays: cycleSettings.gypsumDays,
        today: todayIso,
        summary,
        filters: {
          areas: Array.from(areasSet).sort(),
          plots: Array.from(plotsMap.values()).sort((a, b) => a.plotName.localeCompare(b.plotName)),
        },
        rows,
      },
    });
  } catch (err) {
    next(err);
  }
}

// POST /api/salt-harvest/entries
async function createHarvestEntry(req, res, next) {
  try {
    await ensureSaltHarvestSchema();
    const { saltpanId, actualHarvestDate, harvestedQuantityMT, supervisorId, remarks, heapPhotoUrl } = req.body;
    const panId = parseInt(saltpanId, 10);
    const qty = Number(harvestedQuantityMT);
    const harvestDate = toIsoDate(actualHarvestDate) || getLocalTodayIso();
    const supId = supervisorId ? parseInt(supervisorId, 10) : req.user.userId;

    if (!Number.isFinite(panId) || panId <= 0) {
      throw new ApiError(400, 'Please select a valid pan');
    }
    if (!Number.isFinite(qty) || qty <= 0) {
      throw new ApiError(400, 'Harvested quantity (MT) must be greater than zero');
    }
    if (!hasSaltpanAccess(req.user, panId)) {
      throw new ApiError(403, 'You do not have access to this pan');
    }

    const result = await withTransaction(async (tx, s) => {
      const cycleSettings = await getHarvestCycleSettings(tx);

      // Lock pan row
      const panRes = await new s.Request(tx)
        .input('SaltpanId', s.Int, panId)
        .query(`SELECT * FROM dbo.Saltpans WITH (UPDLOCK, HOLDLOCK) WHERE SaltpanId = @SaltpanId`);
      const pan = panRes.recordset[0];
      if (!pan) throw new ApiError(404, 'Pan not found');
      if (!pan.IsActive || String(pan.Status || '').toUpperCase() === 'INACTIVE') {
        throw new ApiError(400, `Cannot record harvest for inactive pan ${pan.PanNumber}`);
      }
      const cycleDays = getCycleDaysForCategory(pan.PanCategory, cycleSettings);

      const lastDate = toIsoDate(pan.LastSaltHarvestDate);
      const currentDue = toIsoDate(pan.NextSaltHarvestDueDate);

      // Prevent duplicate harvesting entry within the same cycle
      const dupSameDate = await new s.Request(tx)
        .input('SaltpanId', s.Int, panId)
        .input('ActualHarvestDate', s.Date, harvestDate)
        .query(`
          SELECT TOP 1 HarvestCycleId
          FROM dbo.SaltHarvestCycles
          WHERE SaltpanId = @SaltpanId AND ActualHarvestDate = @ActualHarvestDate
        `);
      if (dupSameDate.recordset[0]) {
        throw new ApiError(409, `Duplicate entry blocked: Pan ${pan.PanNumber} already has a harvesting entry on ${harvestDate}.`);
      }

      if (lastDate && currentDue) {
        if (harvestDate === lastDate) {
          throw new ApiError(409, `Duplicate cycle entry blocked: Pan ${pan.PanNumber} was already harvested on ${lastDate}.`);
        }
        if (harvestDate > lastDate && harvestDate < currentDue) {
          throw new ApiError(
            409,
            `Duplicate entry blocked within active cycle: Pan ${pan.PanNumber} was harvested on ${lastDate} and its next cycle is due on ${currentDue}.`
          );
        }
      }

      // Compute cycle number
      const cntRes = await new s.Request(tx)
        .input('SaltpanId', s.Int, panId)
        .query(`SELECT ISNULL(MAX(CycleNumber), 0) AS MaxCycle FROM dbo.SaltHarvestCycles WHERE SaltpanId = @SaltpanId`);
      const nextCycleNumber = Number(cntRes.recordset[0].MaxCycle || 0) + 1;
      const nextDueDate = addDaysIso(harvestDate, cycleDays);

      // Lookup active SALT product
      const prodRes = await new s.Request(tx).query(
        `SELECT TOP 1 ProductId FROM dbo.Products WHERE Category = 'SALT' AND IsActive = 1 ORDER BY ProductId`
      );
      const saltProductId = prodRes.recordset[0]?.ProductId;
      if (!saltProductId) {
        throw new ApiError(400, 'No active SALT product found in Products master');
      }

      // 1. Insert into existing dbo.SaltProduction (reusing production module)
      const idempKey = `HARVEST_CYCLE_${panId}_${harvestDate}`;
      const prodIns = await new s.Request(tx)
        .input('ProductionDate', s.Date, harvestDate)
        .input('SaltpanId', s.Int, panId)
        .input('ProductId', s.Int, saltProductId)
        .input('ProductionQuantityMT', s.Decimal(14, 3), qty)
        .input('HarvestedQuantityMT', s.Decimal(14, 3), qty)
        .input('QualityGrade', s.NVarChar(40), 'Grade-A Industrial')
        .input('RecordedBy', s.Int, supId)
        .input('Remarks', s.NVarChar(400), remarks || `Auto ${cycleDays}-day harvest cycle #${nextCycleNumber}`)
        .input('Status', s.NVarChar(30), 'APPROVED')
        .input('IdempotencyKey', s.NVarChar(80), idempKey)
        .query(`
          INSERT INTO dbo.SaltProduction
            (ProductionDate, SaltpanId, ProductId, ProductionQuantityMT, HarvestedQuantityMT, QualityGrade, RecordedBy, Remarks, Status, IdempotencyKey)
          OUTPUT INSERTED.SaltProductionId
          VALUES
            (@ProductionDate, @SaltpanId, @ProductId, @ProductionQuantityMT, @HarvestedQuantityMT, @QualityGrade, @RecordedBy, @Remarks, @Status, @IdempotencyKey)
        `);
      const saltProductionId = prodIns.recordset[0].SaltProductionId;

      // 2. Connect directly to existing StockRegister & StockTransactions
      await applyStockMovement({
        transaction: tx,
        productId: saltProductId,
        saltpanId: panId,
        transactionType: 'PRODUCTION_RECEIPT',
        quantityMT: qty,
        referenceType: 'SaltProduction',
        referenceId: saltProductionId,
        reason: `Salt Harvest Cycle #${nextCycleNumber} (${pan.PanNumber})`,
        idempotencyKey: idempKey,
        userId: supId,
        approvedBy: req.user.userId,
      });

      // 3. Record harvesting cycle history (auto-map GPS Lat/Lng from Daily Pan Report / Saltpans)
      const mappedLat = pan.Latitude != null ? Number(pan.Latitude) : null;
      const mappedLng = pan.Longitude != null ? Number(pan.Longitude) : null;
      const mappedAcc = pan.GpsAccuracyM != null ? Number(pan.GpsAccuracyM) : null;
      const cycIns = await new s.Request(tx)
        .input('SaltpanId', s.Int, panId)
        .input('CycleNumber', s.Int, nextCycleNumber)
        .input('CycleStartDate', s.Date, lastDate || null)
        .input('DueDate', s.Date, currentDue || null)
        .input('ActualHarvestDate', s.Date, harvestDate)
        .input('HarvestedQuantityMT', s.Decimal(14, 3), qty)
        .input('IntervalDays', s.Int, cycleDays)
        .input('SaltProductionId', s.Int, saltProductionId)
        .input('SupervisorId', s.Int, supId)
        .input('Remarks', s.NVarChar(500), remarks || null)
        .input('HeapPhotoUrl', s.NVarChar(500), heapPhotoUrl || null)
        .input('Latitude', s.Float, mappedLat)
        .input('Longitude', s.Float, mappedLng)
        .input('GpsAccuracyM', s.Float, mappedAcc)
        .input('Status', s.NVarChar(30), 'COMPLETED')
        .query(`
          INSERT INTO dbo.SaltHarvestCycles
            (SaltpanId, CycleNumber, CycleStartDate, DueDate, ActualHarvestDate, HarvestedQuantityMT, IntervalDays, SaltProductionId, SupervisorId, Remarks, HeapPhotoUrl, Latitude, Longitude, GpsAccuracyM, Status)
          OUTPUT INSERTED.*
          VALUES
            (@SaltpanId, @CycleNumber, @CycleStartDate, @DueDate, @ActualHarvestDate, @HarvestedQuantityMT, @IntervalDays, @SaltProductionId, @SupervisorId, @Remarks, @HeapPhotoUrl, @Latitude, @Longitude, @GpsAccuracyM, @Status)
        `);

      // 4. Update existing Saltpans row with completed status & next due date
      await new s.Request(tx)
        .input('SaltpanId', s.Int, panId)
        .input('LastHarvestDate', s.Date, harvestDate)
        .input('NextDueDate', s.Date, nextDueDate)
        .query(`
          UPDATE dbo.Saltpans
          SET LastSaltHarvestDate = @LastHarvestDate,
              NextSaltHarvestDueDate = @NextDueDate,
              ExpectedHarvestDate = @NextDueDate,
              SaltHarvestStatus = 'COMPLETED',
              UpdatedAt = SYSUTCDATETIME()
          WHERE SaltpanId = @SaltpanId
        `);

      return {
        cycle: cycIns.recordset[0],
        saltProductionId,
        panNumber: pan.PanNumber,
        nextDueDate,
        cycleDays,
      };
    });

    await logAudit({
      userId: req.user.userId,
      username: req.user.username || 'SYSTEM',
      action: 'CREATE',
      module: 'SaltHarvest',
      recordId: result.cycle.HarvestCycleId,
      newValue: result,
      ipAddress: req.clientIp || req.ip,
    });

    res.status(201).json({
      success: true,
      message: `Harvest recorded for ${result.panNumber} (${qty} MT). Status set to COMPLETED; next cycle due on ${result.nextDueDate}.`,
      data: result,
    });
  } catch (err) {
    next(err);
  }
}

// GET /api/salt-harvest/history
async function getHarvestHistory(req, res, next) {
  try {
    await ensureSaltHarvestSchema();
    const scope = getSaltpanScopeFilter(req.user, 's.SaltpanId');
    const conds = [scope.clause];
    const params = [...(scope.params || [])];

    if (req.query.saltpanId) {
      conds.push('c.SaltpanId = @SaltpanId');
      params.push({ name: 'SaltpanId', type: sql.Int, value: parseInt(req.query.saltpanId, 10) });
    }
    if (req.query.startDate) {
      conds.push('c.ActualHarvestDate >= @StartDate');
      params.push({ name: 'StartDate', type: sql.Date, value: req.query.startDate });
    }
    if (req.query.endDate) {
      conds.push('c.ActualHarvestDate <= @EndDate');
      params.push({ name: 'EndDate', type: sql.Date, value: req.query.endDate });
    }

    const rowsRes = await executeQuery(
      `
        SELECT TOP 300
          c.HarvestCycleId,
          c.SaltpanId,
          c.CycleNumber,
          c.CycleStartDate,
          c.DueDate,
          c.ActualHarvestDate,
          c.HarvestedQuantityMT,
          c.IntervalDays,
          c.SaltProductionId,
          c.Remarks,
          c.HeapPhotoUrl,
          COALESCE(c.Latitude, s.Latitude) AS Latitude,
          COALESCE(c.Longitude, s.Longitude) AS Longitude,
          COALESCE(c.GpsAccuracyM, s.GpsAccuracyM) AS GpsAccuracyM,
          c.Status,
          c.CreatedAt,
          s.Location AS Area,
          lp.PlotName AS Section,
          s.PanCategory AS Pathi,
          s.PanNumber,
          s.PanName,
          u.FullName AS SupervisorName
        FROM dbo.SaltHarvestCycles c
        INNER JOIN dbo.Saltpans s ON s.SaltpanId = c.SaltpanId
        LEFT JOIN dbo.LocationPlots lp ON lp.PlotId = s.PlotId
        LEFT JOIN dbo.Users u ON u.UserId = c.SupervisorId
        WHERE ${conds.join(' AND ')}
        ORDER BY c.ActualHarvestDate DESC, c.HarvestCycleId DESC
      `,
      params
    );

    res.json({ success: true, data: rowsRes.recordset });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  getHarvestConfig,
  updateHarvestConfig,
  getHarvestSummary,
  getHarvestSchedule,
  createHarvestEntry,
  getHarvestHistory,
};
