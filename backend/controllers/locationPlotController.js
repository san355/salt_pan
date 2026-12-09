const { executeQuery, withTransaction, sql } = require('../config/db');
const ApiError = require('../utils/apiError');
const { logAudit } = require('../utils/auditLogger');
const { triggerAlert, getOperationalRules } = require('../services/alertService');
const { getSaltpanScopeFilter, hasSaltpanAccess } = require('../middleware/rbac');

const PDF_OBSERVATIONS = [
  'KKS is the largest recorded production location, with 478 Patthy and 303 Theppam.',
  'TSM-1 has 119 Patthy.',
  'Refinery has 103 Patthy.',
  'SBM-4 has 100 Patthy.',
  'SBM-3 has equal recorded counts of Patthy and Theppam (34 each).',
];

async function listLocationPlots(req, res, next) {
  try {
    const entryDate = req.query.date || new Date().toISOString().slice(0, 10);
    const locationCode = req.query.locationCode || null;
    const plotId = req.query.plotId ? parseInt(req.query.plotId, 10) : null;
    const areaType = req.query.areaType || null;
    const panScope = getSaltpanScopeFilter(req.user, 'lp.SaltpanId');

    const rules = await getOperationalRules();

    const rowsRes = await executeQuery(
      `SELECT
          lp.PlotId, lp.SaltpanId, lp.LocationCode, lp.LocationName, lp.PlotName, lp.PlotOrder, lp.AreaType,
          lp.PanHeightM AS MasterPanHeightM, lp.PanWidthM AS MasterPanWidthM,
          lp.PatthyCount AS MasterPatthyCount, lp.TheppamCount AS MasterTheppamCount,
          lp.TheppamHasStar, lp.HasTheppamData, lp.Remarks AS MasterRemarks,
          dpe.PlotEntryId,
          ISNULL(dpe.EntryDate, @EntryDate) AS EntryDate,
          CASE WHEN dpe.PlotEntryId IS NOT NULL AND dpe.EntryDate = @EntryDate THEN 1 ELSE 0 END AS HasEntryForSelectedDate,
          ISNULL(dpe.PatthyCount, lp.PatthyCount) AS PatthyCount,
          COALESCE(dpe.TheppamCount, lp.TheppamCount) AS TheppamCount,
          dpe.PanHeightM,
          dpe.PanWidthM,
          dpe.VerticalLineWorkerCount,
          dpe.HorizontalLineWorkerCount,
          dpe.PatthyTemperatureC,
          dpe.TheppamTemperatureC,
          dpe.WaterFlowStatus,
          dpe.HarvestCompleted,
          dpe.BrineLevelCm,
          dpe.BrineDensityBe,
          dpe.TemperatureC,
          dpe.PanCondition,
          ISNULL(dpe.SaltProductionMT, 0) AS SaltProductionMT,
          ISNULL(dpe.GypsumCollectedMT, 0) AS GypsumCollectedMT,
          ISNULL(dpe.IsInvalidData, 0) AS IsInvalidData,
          dpe.ValidationAlertReason,
          dpe.Remarks AS EntryRemarks,
          u.FullName AS EnteredByName,
          dpe.UpdatedAt AS LastUpdatedAt,
          hc.StartDate AS HarvestStartDate,
          CASE WHEN hc.StartDate IS NULL THEN NULL
               ELSE DATEDIFF(DAY, hc.StartDate, CAST(GETDATE() AS DATE)) END AS HarvestDaysElapsed
       FROM dbo.LocationPlots lp
       OUTER APPLY (
         SELECT TOP 1 *
         FROM dbo.DailyPlotEntries d1
         WHERE d1.PlotId = lp.PlotId AND d1.EntryDate = @EntryDate AND d1.IsDeleted = 0
         ORDER BY d1.EntryDate DESC, d1.PlotEntryId DESC
       ) dpe
       LEFT JOIN dbo.PanHarvestCycles hc ON hc.PlotId = lp.PlotId AND hc.HarvestConfirmedAt IS NULL
       LEFT JOIN dbo.Users u ON u.UserId = dpe.EnteredBy
       WHERE lp.IsActive = 1
         AND ${panScope.clause}
         AND (@LocationCode IS NULL OR lp.LocationCode = @LocationCode)
         AND (@PlotId IS NULL OR lp.PlotId = @PlotId)
         AND (@AreaType IS NULL OR lp.AreaType = @AreaType)
       ORDER BY
         CASE lp.LocationCode
           WHEN 'TSM-1' THEN 1
           WHEN 'TSM-2' THEN 2
           WHEN 'SBM-1' THEN 3
           WHEN 'SBM-2' THEN 4
           WHEN 'SBM-3' THEN 5
           WHEN 'SBM-4' THEN 6
           WHEN 'Refinery' THEN 7
           WHEN 'Melmanthai' THEN 8
           WHEN 'KKS' THEN 9
           ELSE 10
         END,
         lp.PlotOrder`,
      [
        { name: 'EntryDate', type: sql.Date, value: entryDate },
        { name: 'LocationCode', type: sql.NVarChar(40), value: locationCode },
        { name: 'PlotId', type: sql.Int, value: plotId },
        { name: 'AreaType', type: sql.NVarChar(30), value: areaType },
      ]
    );

    const allRowsRes = await executeQuery(
      `SELECT lp.LocationCode, lp.PatthyCount AS MasterPatthy, lp.TheppamCount AS MasterTheppam,
              ISNULL(dpe.PatthyCount, lp.PatthyCount) AS LivePatthy,
              ISNULL(dpe.TheppamCount, ISNULL(lp.TheppamCount, 0)) AS LiveTheppam,
              ISNULL(dpe.SaltProductionMT, 0) AS SaltMT,
              ISNULL(dpe.GypsumCollectedMT, 0) AS GypsumMT,
              ISNULL(dpe.IsInvalidData, 0) AS IsInvalidData
       FROM dbo.LocationPlots lp
       OUTER APPLY (
         SELECT TOP 1 * FROM dbo.DailyPlotEntries d1
         WHERE d1.PlotId = lp.PlotId AND d1.EntryDate = @EntryDate AND d1.IsDeleted = 0
         ORDER BY d1.EntryDate DESC
       ) dpe
       WHERE lp.IsActive = 1 AND ${panScope.clause}`,
      [{ name: 'EntryDate', type: sql.Date, value: entryDate }]
    );

    const summaryMap = {};
    for (const r of allRowsRes.recordset) {
      if (!summaryMap[r.LocationCode]) {
        summaryMap[r.LocationCode] = {
          LocationCode: r.LocationCode,
          PlotCount: 0,
          TotalPatthy: 0,
          TotalTheppam: 0,
          TotalSaltMT: 0,
          TotalGypsumMT: 0,
          InvalidCount: 0,
        };
      }
      const s = summaryMap[r.LocationCode];
      s.PlotCount += 1;
      s.TotalPatthy += Number(r.LivePatthy || 0);
      s.TotalTheppam += Number(r.LiveTheppam || 0);
      s.TotalSaltMT += Number(r.SaltMT || 0);
      s.TotalGypsumMT += Number(r.GypsumMT || 0);
      if (r.IsInvalidData) s.InvalidCount += 1;
    }

    res.json({
      success: true,
      data: {
        entryDate,
        rules,
        observations: PDF_OBSERVATIONS,
        locations: Object.values(summaryMap),
        plots: rowsRes.recordset,
      },
    });
  } catch (err) {
    next(err);
  }
}

async function updateLocationPlot(req, res, next) {
  try {
    if (req.user.role !== 'SUPERVISOR') {
      throw new ApiError(403, 'Only a Supervisor can maintain pan dimensions');
    }

    const plotId = parseInt(req.params.plotId, 10);
    const panHeightM = Number(req.body.panHeightM);
    const panWidthM = Number(req.body.panWidthM);
    if (!Number.isInteger(plotId) || plotId <= 0) throw new ApiError(400, 'A valid plot ID is required');
    if (!Number.isFinite(panHeightM) || panHeightM <= 0 || panHeightM > 500) {
      throw new ApiError(400, 'Pan height must be between 0 and 500 metres');
    }
    if (!Number.isFinite(panWidthM) || panWidthM <= 0 || panWidthM > 500) {
      throw new ApiError(400, 'Pan width must be between 0 and 500 metres');
    }

    const updated = await withTransaction(async (tx, s) => {
      const currentRes = await new s.Request(tx)
        .input('PlotId', s.Int, plotId)
        .query(`SELECT * FROM dbo.LocationPlots WHERE PlotId = @PlotId AND IsActive = 1`);
      const current = currentRes.recordset[0];
      if (!current) throw new ApiError(404, 'Location plot not found');
      if (!hasSaltpanAccess(req.user, current.SaltpanId)) {
        throw new ApiError(403, 'You do not have access to this assigned pan');
      }

      const updateRes = await new s.Request(tx)
        .input('PlotId', s.Int, plotId)
        .input('PanHeightM', s.Decimal(10, 2), panHeightM)
        .input('PanWidthM', s.Decimal(10, 2), panWidthM)
        .input('UpdatedBy', s.Int, req.user.userId)
        .query(`
          UPDATE dbo.LocationPlots
          SET PanHeightM = @PanHeightM, PanWidthM = @PanWidthM,
              UpdatedBy = @UpdatedBy, UpdatedAt = SYSUTCDATETIME()
          OUTPUT INSERTED.*
          WHERE PlotId = @PlotId
        `);

      await logAudit({
        transaction: tx,
        userId: req.user.userId,
        username: req.user.username,
        action: 'SUPERVISOR_PAN_MASTER_UPDATED',
        module: 'LocationPlots',
        recordId: plotId,
        previousValue: current,
        newValue: updateRes.recordset[0],
        ipAddress: req.clientIp,
      });
      return updateRes.recordset[0];
    });

    res.json({ success: true, data: updated });
  } catch (err) {
    next(err);
  }
}

async function savePlotEntry(req, res, next) {
  try {
    // Defense in depth: strictly SUPERVISOR only (not MD, not Manager)
    if (req.user.role !== 'SUPERVISOR') {
      throw new ApiError(403, 'Location-wise saltpan plot fields can only be edited by a Supervisor');
    }

    const b = req.body;
    const plotId = parseInt(b.plotId, 10);
    if (!plotId) throw new ApiError(400, 'plotId is required');

    const entryDate = b.entryDate || new Date().toISOString().slice(0, 10);
    const toOptionalNumber = (value) => value === null || value === undefined || value === '' ? null : Number(value);
    const patthy = toOptionalNumber(b.patthyCount);
    const theppam = toOptionalNumber(b.theppamCount);
    const panHeightM = toOptionalNumber(b.panHeightM);
    const panWidthM = toOptionalNumber(b.panWidthM);
    const verticalLineWorkerCount = toOptionalNumber(b.verticalLineWorkerCount);
    const horizontalLineWorkerCount = toOptionalNumber(b.horizontalLineWorkerCount);
    const patthyTemperatureC = toOptionalNumber(b.patthyTemperatureC);
    const theppamTemperatureC = toOptionalNumber(b.theppamTemperatureC);
    const waterFlowStatus = b.waterFlowStatus === true || b.waterFlowStatus === 'FLOWING'
      ? 1
      : b.waterFlowStatus === false || b.waterFlowStatus === 'NOT_FLOWING' ? 0 : null;
    const harvestCompleted = b.harvestCompleted === true ? 1 : 0;
    const brineLevel = Number(b.brineLevelCm);
    const density = Number(b.brineDensityBe);
    const temp = b.temperatureC !== null && b.temperatureC !== undefined && b.temperatureC !== '' ? Number(b.temperatureC) : null;
    const saltMT = Number(b.saltProductionMT || 0);
    const gypsumMT = Number(b.gypsumCollectedMT || 0);
    const condition = String(b.panCondition || 'GOOD').trim();

    const saved = await withTransaction(async (tx, s) => {
      const plotRes = await new s.Request(tx)
        .input('PlotId', s.Int, plotId)
        .query(`SELECT * FROM dbo.LocationPlots WHERE PlotId = @PlotId AND IsActive = 1`);
      const plot = plotRes.recordset[0];
      if (!plot) throw new ApiError(404, 'Location plot not found');
      if (!hasSaltpanAccess(req.user, plot.SaltpanId)) {
        throw new ApiError(403, 'You do not have access to this assigned pan');
      }

      const rules = await getOperationalRules(tx);
      const reasons = [];

      if (patthy === null || !Number.isInteger(patthy) || patthy < 0 || patthy > 500) {
        reasons.push('Patthy count is missing or invalid');
      } else if (patthy !== Number(plot.PatthyCount)) {
        reasons.push(`Patthy count ${patthy} does not match expected count ${plot.PatthyCount}`);
      }
      if (plot.HasTheppamData && (theppam === null || !Number.isInteger(theppam) || theppam < 0 || theppam > 500)) {
        reasons.push('Theppam count is missing or invalid');
      } else if (plot.HasTheppamData && theppam !== Number(plot.TheppamCount)) {
        reasons.push(`Theppam count ${theppam} does not match expected count ${plot.TheppamCount}`);
      }
      if (panHeightM !== null && (!Number.isFinite(panHeightM) || panHeightM <= 0)) {
        reasons.push('Pan height must be greater than zero metres');
      }
      if (panWidthM !== null && (!Number.isFinite(panWidthM) || panWidthM <= 0)) {
        reasons.push('Pan width must be greater than zero metres');
      }
      if (verticalLineWorkerCount !== null && (!Number.isInteger(verticalLineWorkerCount) || verticalLineWorkerCount < 0)) {
        reasons.push('Vertical line worker count must be a non-negative whole number');
      }
      if (horizontalLineWorkerCount !== null && (!Number.isInteger(horizontalLineWorkerCount) || horizontalLineWorkerCount < 0)) {
        reasons.push('Horizontal line worker count must be a non-negative whole number');
      }
      if (patthyTemperatureC === null || !Number.isFinite(patthyTemperatureC) || patthyTemperatureC < 24 || patthyTemperatureC > 26) {
        reasons.push('Patthy temperature must be between 24°C and 26°C');
      }
      if (plot.HasTheppamData && (
        theppamTemperatureC === null
        || !Number.isFinite(theppamTemperatureC)
        || theppamTemperatureC < 7
        || theppamTemperatureC > 24
      )) {
        reasons.push('Theppam temperature must be between 7°C and 24°C');
      }
      if (waterFlowStatus === null) {
        reasons.push('Water flow status is required');
      } else if (waterFlowStatus === 0) {
        reasons.push('Water is not flowing');
      }
      if (Number.isNaN(density) || density < rules.crystallizerDensityMin || density > rules.crystallizerDensityMax) {
        reasons.push(`Brine density ${density}°Bé outside reference ${rules.crystallizerDensityMin}–${rules.crystallizerDensityMax}°Bé`);
      }
      if (Number.isNaN(brineLevel) || brineLevel < rules.crystallizerWaterMin || brineLevel > rules.crystallizerWaterMax) {
        reasons.push(`Brine level ${brineLevel} cm outside range ${rules.crystallizerWaterMin}–${rules.crystallizerWaterMax} cm`);
      }
      if (temp === null) {
        reasons.push('Water temperature is required');
      } else if (!Number.isFinite(temp) || temp < 0 || temp > rules.tempMaxC) {
        reasons.push(`Temperature ${temp}°C outside valid range (0–${rules.tempMaxC}°C)`);
      }
      if (saltMT < 0 || gypsumMT < 0) {
        reasons.push('Negative production quantity entered');
      }
      if (['POOR', 'DAMAGED', 'CONTAMINATED', 'LEAKAGE'].includes(condition.toUpperCase())) {
        reasons.push(`Abnormal pan condition reported: ${condition}`);
      }

      const isInvalid = reasons.length > 0 ? 1 : 0;
      const alertReason = reasons.length > 0 ? reasons.join('; ') : null;

      await new s.Request(tx)
        .input('EntryDate', s.Date, entryDate)
        .input('PlotId', s.Int, plot.PlotId)
        .input('LocationCode', s.NVarChar(40), plot.LocationCode)
        .input('PlotName', s.NVarChar(80), plot.PlotName)
        .input('PatthyCount', s.Int, Number.isInteger(patthy) && patthy >= 0 ? patthy : 0)
        .input('TheppamCount', s.Int, Number.isInteger(theppam) && theppam >= 0 ? theppam : null)
        .input('PanHeightM', s.Decimal(10, 2), Number.isFinite(panHeightM) && panHeightM > 0 ? panHeightM : null)
        .input('PanWidthM', s.Decimal(10, 2), Number.isFinite(panWidthM) && panWidthM > 0 ? panWidthM : null)
        .input('VerticalLineWorkerCount', s.Int, Number.isInteger(verticalLineWorkerCount) && verticalLineWorkerCount >= 0 ? verticalLineWorkerCount : null)
        .input('HorizontalLineWorkerCount', s.Int, Number.isInteger(horizontalLineWorkerCount) && horizontalLineWorkerCount >= 0 ? horizontalLineWorkerCount : null)
        .input('PatthyTemperatureC', s.Decimal(5, 2), Number.isFinite(patthyTemperatureC) ? patthyTemperatureC : null)
        .input('TheppamTemperatureC', s.Decimal(5, 2), Number.isFinite(theppamTemperatureC) ? theppamTemperatureC : null)
        .input('WaterFlowStatus', s.Bit, waterFlowStatus)
        .input('HarvestCompleted', s.Bit, harvestCompleted)
        .input('BrineLevelCm', s.Decimal(10, 2), Number.isNaN(brineLevel) ? 0 : brineLevel)
        .input('BrineDensityBe', s.Decimal(6, 2), Number.isNaN(density) ? 0 : density)
        .input('TemperatureC', s.Decimal(5, 2), temp !== null && !Number.isNaN(temp) ? temp : null)
        .input('PanCondition', s.NVarChar(60), condition)
        .input('SaltProductionMT', s.Decimal(14, 3), saltMT)
        .input('GypsumCollectedMT', s.Decimal(14, 3), gypsumMT)
        .input('IsInvalid', s.Bit, isInvalid)
        .input('AlertReason', s.NVarChar(500), alertReason)
        .input('Remarks', s.NVarChar(500), b.remarks || null)
        .input('EnteredBy', s.Int, req.user.userId)
        .query(`
          MERGE dbo.DailyPlotEntries AS tgt
          USING (SELECT @EntryDate AS EntryDate, @PlotId AS PlotId) AS src
          ON tgt.EntryDate = src.EntryDate AND tgt.PlotId = src.PlotId
          WHEN MATCHED THEN
            UPDATE SET PatthyCount=@PatthyCount, TheppamCount=@TheppamCount,
                       PanHeightM=@PanHeightM, PanWidthM=@PanWidthM,
                       VerticalLineWorkerCount=@VerticalLineWorkerCount, HorizontalLineWorkerCount=@HorizontalLineWorkerCount,
                       PatthyTemperatureC=@PatthyTemperatureC, TheppamTemperatureC=@TheppamTemperatureC,
                       WaterFlowStatus=@WaterFlowStatus, HarvestCompleted=@HarvestCompleted,
                       BrineLevelCm=@BrineLevelCm,
                       BrineDensityBe=@BrineDensityBe, TemperatureC=@TemperatureC, PanCondition=@PanCondition,
                       SaltProductionMT=@SaltProductionMT, GypsumCollectedMT=@GypsumCollectedMT,
                       IsInvalidData=@IsInvalid, ValidationAlertReason=@AlertReason, Remarks=@Remarks,
                       EnteredBy=@EnteredBy, IsDeleted=0, UpdatedAt=SYSUTCDATETIME()
          WHEN NOT MATCHED THEN
            INSERT (EntryDate, PlotId, LocationCode, PlotName, PatthyCount, TheppamCount,
                    PanHeightM, PanWidthM, VerticalLineWorkerCount, HorizontalLineWorkerCount,
                    PatthyTemperatureC, TheppamTemperatureC, WaterFlowStatus, HarvestCompleted, BrineLevelCm, BrineDensityBe,
                    TemperatureC, PanCondition, SaltProductionMT, GypsumCollectedMT, IsInvalidData, ValidationAlertReason, Remarks, EnteredBy)
            VALUES (@EntryDate, @PlotId, @LocationCode, @PlotName, @PatthyCount, @TheppamCount,
                    @PanHeightM, @PanWidthM, @VerticalLineWorkerCount, @HorizontalLineWorkerCount,
                    @PatthyTemperatureC, @TheppamTemperatureC, @WaterFlowStatus, @HarvestCompleted, @BrineLevelCm, @BrineDensityBe,
                    @TemperatureC, @PanCondition, @SaltProductionMT, @GypsumCollectedMT, @IsInvalid, @AlertReason, @Remarks, @EnteredBy);
        `);

      const savedRowRes = await new s.Request(tx)
        .input('EntryDate', s.Date, entryDate)
        .input('PlotId', s.Int, plot.PlotId)
        .query(`SELECT * FROM dbo.DailyPlotEntries WHERE EntryDate = @EntryDate AND PlotId = @PlotId`);
      const savedRow = savedRowRes.recordset[0];

      if (harvestCompleted) {
        await new s.Request(tx)
          .input('PlotId', s.Int, plot.PlotId)
          .input('EntryDate', s.Date, entryDate)
          .query(`
            UPDATE dbo.PanHarvestCycles
            SET HarvestConfirmedAt = @EntryDate, UpdatedAt = SYSUTCDATETIME()
            WHERE PlotId = @PlotId AND HarvestConfirmedAt IS NULL
          `);
      } else if (temp !== null && Number.isFinite(temp) && temp >= 24) {
        await new s.Request(tx)
          .input('PlotId', s.Int, plot.PlotId)
          .input('EntryDate', s.Date, entryDate)
          .input('PlotEntryId', s.BigInt, savedRow.PlotEntryId)
          .input('CreatedBy', s.Int, req.user.userId)
          .query(`
            IF NOT EXISTS (
              SELECT 1 FROM dbo.PanHarvestCycles
              WHERE PlotId = @PlotId AND HarvestConfirmedAt IS NULL
            )
              INSERT INTO dbo.PanHarvestCycles (PlotId, StartDate, StartEntryId, CreatedBy)
              VALUES (@PlotId, @EntryDate, @PlotEntryId, @CreatedBy)
          `);
      }

      if (isInvalid) {
        const assignedSupervisors = await new s.Request(tx)
          .input('SaltpanId', s.Int, plot.SaltpanId)
          .query(`
            SELECT DISTINCT u.UserId
            FROM dbo.UserSaltpanAssignments usa
            INNER JOIN dbo.Users u ON u.UserId = usa.UserId
            INNER JOIN dbo.Roles r ON r.RoleId = u.RoleId
            WHERE usa.SaltpanId = @SaltpanId AND usa.IsActive = 1
              AND u.IsActive = 1 AND r.RoleName = 'SUPERVISOR'
          `);
        await triggerAlert({
          transaction: tx,
          alertKey: `INVALID_PLOT_${plot.PlotId}_${entryDate}`,
          alertType: 'INVALID_PLOT_DATA',
          severity: 'HIGH',
          siteId: plot.SiteId || null,
          panId: plot.PanId || null,
          title: `Invalid / Out-of-Range Data (${plot.LocationCode} — ${plot.PlotName})`,
          message: `Supervisor ${req.user.fullName} submitted flagged data on ${entryDate}: ${alertReason}`,
          sourceModule: 'DailyPlotEntries',
          sourceRecordId: savedRow.PlotEntryId,
          roleTargets: ['MD', 'MANAGER'],
          userTargets: assignedSupervisors.recordset.map((user) => user.UserId),
        });
      }

      await logAudit({
        transaction: tx,
        userId: req.user.userId,
        username: req.user.username,
        action: 'SUPERVISOR_PLOT_ENTRY',
        module: 'DailyPlotEntries',
        recordId: savedRow.PlotEntryId,
        newValue: savedRow,
        changeReason: alertReason || 'Supervisor updated location plot entry',
        ipAddress: req.clientIp,
      });

      return savedRow;
    });

    res.status(201).json({
      success: true,
      data: saved,
      alertTriggered: Boolean(saved.IsInvalidData),
      alertMessage: saved.ValidationAlertReason || null,
    });
  } catch (err) {
    next(err);
  }
}

async function deletePlotEntry(req, res, next) {
  try {
    if (req.user.role !== 'SUPERVISOR') {
      throw new ApiError(403, 'Only a Supervisor can delete a plot entry');
    }

    const entryId = parseInt(req.params.entryId, 10);
    if (!Number.isInteger(entryId) || entryId <= 0) {
      throw new ApiError(400, 'A valid plot entry ID is required');
    }

    await withTransaction(async (tx, s) => {
      const request = new s.Request(tx);
      const entryResult = await request
        .input('PlotEntryId', s.BigInt, entryId)
        .query(`
          SELECT dpe.*, lp.SaltpanId
          FROM dbo.DailyPlotEntries dpe
          INNER JOIN dbo.LocationPlots lp ON lp.PlotId = dpe.PlotId
          WHERE dpe.PlotEntryId = @PlotEntryId AND dpe.IsDeleted = 0
        `);
      const entry = entryResult.recordset[0];
      if (!entry) throw new ApiError(404, 'Plot entry not found');
      if (!hasSaltpanAccess(req.user, entry.SaltpanId)) {
        throw new ApiError(403, 'You do not have access to this assigned pan');
      }

      await new s.Request(tx)
        .input('PlotEntryId', s.BigInt, entryId)
        .input('EnteredBy', s.Int, req.user.userId)
        .query(`
          UPDATE dbo.DailyPlotEntries
          SET IsDeleted = 1, EnteredBy = @EnteredBy, UpdatedAt = SYSUTCDATETIME()
          WHERE PlotEntryId = @PlotEntryId
        `);

      await logAudit({
        transaction: tx,
        userId: req.user.userId,
        username: req.user.username,
        action: 'SUPERVISOR_PLOT_ENTRY_DELETED',
        module: 'DailyPlotEntries',
        recordId: entryId,
        previousValue: entry,
        changeReason: 'Supervisor removed plot entry from the active daily view',
        ipAddress: req.clientIp,
      });
    });

    res.json({ success: true, message: 'Plot entry deleted' });
  } catch (err) {
    next(err);
  }
}

async function listInvalidPlotAlerts(req, res, next) {
  try {
    const panScope = getSaltpanScopeFilter(req.user, 'lp.SaltpanId');
    const r = await executeQuery(`
      SELECT dpe.*,
             lp.AreaType,
             lp.PatthyCount AS MasterPatthyCount,
             lp.TheppamCount AS MasterTheppamCount,
             lp.TheppamHasStar,
             u.FullName AS EnteredByName
      FROM dbo.DailyPlotEntries dpe
      INNER JOIN dbo.LocationPlots lp ON lp.PlotId = dpe.PlotId
      INNER JOIN dbo.Users u ON u.UserId = dpe.EnteredBy
      WHERE dpe.IsInvalidData = 1 AND dpe.IsDeleted = 0 AND ${panScope.clause}
      ORDER BY dpe.EntryDate DESC, dpe.UpdatedAt DESC
    `);
    res.json({ success: true, data: r.recordset });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  listLocationPlots,
  updateLocationPlot,
  savePlotEntry,
  deletePlotEntry,
  listInvalidPlotAlerts,
};
