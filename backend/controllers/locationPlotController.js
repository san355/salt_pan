const { executeQuery, withTransaction, sql } = require('../config/db');
const ApiError = require('../utils/apiError');
const { logAudit } = require('../utils/auditLogger');
const { triggerAlert, getOperationalRules } = require('../services/alertService');
const { getSaltpanScopeFilter, hasSaltpanAccess } = require('../middleware/rbac');
const { resolveUploadFilePath } = require('../services/pipeInspectionService');
const {
  enrichEntriesWithS3Photos,
  enrichPipeInspectionsWithS3Photos,
  listFolderObjects,
  isS3Configured,
} = require('../services/s3Service');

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

async function getPlotPans(req, res, next) {
  try {
    const plotId = parseInt(req.params.plotId, 10);
    const panCategory = (req.query.panCategory || '').trim().toUpperCase() || null;
    const r = await executeQuery(
      `SELECT SaltpanId, PanNumber, PanName, Location, PanCategory, PlotId, Status, PanWidthM, PanHeightM
       FROM dbo.Saltpans
       WHERE PlotId = @PlotId AND IsActive = 1
         AND (@PanCategory IS NULL OR PanCategory = @PanCategory)
       ORDER BY PanCategory, SaltpanId`,
      [
        { name: 'PlotId', type: sql.Int, value: plotId },
        { name: 'PanCategory', type: sql.NVarChar(30), value: panCategory },
      ]
    );
    res.json({ success: true, data: r.recordset });
  } catch (err) {
    next(err);
  }
}

async function generatePlotPans(req, res, next) {
  try {
    const plotId = parseInt(req.params.plotId, 10);
    const plotRes = await executeQuery(`SELECT * FROM dbo.LocationPlots WHERE PlotId = @PlotId`, [
      { name: 'PlotId', type: sql.Int, value: plotId },
    ]);
    const plot = plotRes.recordset[0];
    if (!plot) throw new ApiError(404, 'Plot not found');

    const cleanPlot = plot.PlotName.replace(/[^A-Za-z0-9]+/g, '').toUpperCase().slice(0, 8);
    const prefix = `${plot.LocationCode}-${cleanPlot}`.slice(0, 18);

    const createdCount = await withTransaction(async (tx, s) => {
      let count = 0;
      const insertPan = async (panNumber, panName, panCategory, panType) => {
        const exists = await new s.Request(tx)
          .input('PanNumber', s.NVarChar(30), panNumber)
          .query(`SELECT 1 FROM dbo.Saltpans WHERE PanNumber = @PanNumber`);
        if (exists.recordset.length > 0) return;
        await new s.Request(tx)
          .input('PanNumber', s.NVarChar(30), panNumber)
          .input('PanName', s.NVarChar(120), panName)
          .input('PanType', s.NVarChar(30), panType)
          .input('Location', s.NVarChar(150), plot.LocationCode)
          .input('PlotId', s.Int, plot.PlotId)
          .input('PanCategory', s.NVarChar(30), panCategory)
          .query(`
            INSERT INTO dbo.Saltpans (
              PanNumber, PanName, AreaAcres, AreaHectares, PanType, CapacityKL,
              CurrentWaterLevelCm, CurrentWaterVolKL, Location, PlotId, PanCategory, Status, OpeningDate, IsActive
            )
            VALUES (
              @PanNumber, @PanName, 1.0, 0.4047, @PanType, 1000,
              0, 0, @Location, @PlotId, @PanCategory, 'ACTIVE', '2020-01-01', 1
            )
          `);
        count++;
      };

      const patthyTotal = Number(plot.PatthyCount || 0);
      for (let i = 1; i <= patthyTotal; i++) {
        const num = String(i).padStart(2, '0');
        await insertPan(`${prefix}-PAT-${num}`, `${plot.LocationCode} ${plot.PlotName} Patthy ${num}`, 'PATTHY', 'CRYSTALLIZER');
      }

      const theppamTotal = Number(plot.TheppamCount || 0);
      for (let i = 1; i <= theppamTotal; i++) {
        const num = String(i).padStart(2, '0');
        await insertPan(`${prefix}-THP-${num}`, `${plot.LocationCode} ${plot.PlotName} Theppam ${num}`, 'THEPPAM', 'EVAPORATION');
      }

      return count;
    });

    res.status(201).json({
      success: true,
      message: `Generated ${createdCount} individual Patthy/Theppam pans for ${plot.LocationCode} — ${plot.PlotName}`,
      data: { plotId, createdCount },
    });
  } catch (err) {
    next(err);
  }
}

async function listPanData(req, res, next) {
  try {
    const { syncSevenDayIntervalReminders } = require('../services/panIntervalReminderService');
    const { syncMonthlyPipeReminders } = require('../services/panPipeReminderService');
    await Promise.all([
      syncSevenDayIntervalReminders().catch(() => {}),
      syncMonthlyPipeReminders().catch(() => {}),
    ]);
    const includePans = req.query.includePans === '1' || req.query.includePans === 'true';
    const locationCode = (req.query.locationCode || '').trim() || null;
    const startDate = (req.query.startDate || '').trim() || null;
    const endDate = (req.query.endDate || '').trim() || null;
    const isMd = req.user?.role === 'MD';
    const saltStatusCond = isMd ? "sp.Status = 'APPROVED'" : "sp.Status <> 'REJECTED'";
    const gypsumStatusCond = isMd ? "ge.Status = 'APPROVED'" : "ge.Status <> 'REJECTED'";
    const assignedIds = (req.user?.assignedSaltpanIds || []).map(Number).filter(Boolean);

    let supFilter = '';
    if (req.user?.role === 'SUPERVISOR') {
      supFilter = assignedIds.length > 0
        ? `AND (lp.SaltpanId IN (${assignedIds.join(',')}) OR lp.PlotId IN (SELECT DISTINCT PlotId FROM dbo.Saltpans WHERE SaltpanId IN (${assignedIds.join(',')}) AND PlotId IS NOT NULL))`
        : 'AND 1 = 0';
    } else if ((req.user?.role === 'MANAGER' || req.user?.role === 'PA') && assignedIds.length > 0) {
      supFilter = `AND (lp.SaltpanId IN (${assignedIds.join(',')}) OR lp.PlotId IN (SELECT DISTINCT PlotId FROM dbo.Saltpans WHERE SaltpanId IN (${assignedIds.join(',')}) AND PlotId IS NOT NULL))`;
    }

    const r = await executeQuery(
      `SELECT lp.PlotId, lp.LocationCode, lp.LocationName, lp.PlotName, lp.AreaType,
              lp.PatthyCount, lp.TheppamCount, lp.TheppamGroupCode, lp.HasTheppamData,
              lp.SaltpanId, lp.Remarks, lp.CreatedAt,
              ISNULL((SELECT SUM(ISNULL(s.AreaAcres, 0))
                      FROM dbo.Saltpans s
                      WHERE s.IsActive = 1 AND (s.PlotId = lp.PlotId OR s.SaltpanId = lp.SaltpanId)), 0) AS AreaAcres,
              ISNULL((SELECT SUM(ISNULL(sp.ProductionQuantityMT, 0))
                      FROM dbo.SaltProduction sp
                      INNER JOIN dbo.Saltpans s ON s.SaltpanId = sp.SaltpanId
                      WHERE s.IsActive = 1 AND (s.PlotId = lp.PlotId OR s.SaltpanId = lp.SaltpanId)
                        AND ${saltStatusCond}
                        AND (@StartDate IS NULL OR sp.ProductionDate >= @StartDate)
                        AND (@EndDate IS NULL OR sp.ProductionDate <= @EndDate)), 0) AS SaltMT,
              ISNULL((SELECT SUM(ISNULL(sp.HarvestedQuantityMT, 0))
                      FROM dbo.SaltProduction sp
                      INNER JOIN dbo.Saltpans s ON s.SaltpanId = sp.SaltpanId
                      WHERE s.IsActive = 1 AND (s.PlotId = lp.PlotId OR s.SaltpanId = lp.SaltpanId)
                        AND ${saltStatusCond}
                        AND (@StartDate IS NULL OR sp.ProductionDate >= @StartDate)
                        AND (@EndDate IS NULL OR sp.ProductionDate <= @EndDate)), 0) AS HarvestedMT,
              ISNULL((SELECT SUM(ISNULL(ge.CollectedQuantityMT, 0))
                      FROM dbo.GypsumEntries ge
                      INNER JOIN dbo.Saltpans s ON s.SaltpanId = ge.SaltpanId
                      WHERE s.IsActive = 1 AND (s.PlotId = lp.PlotId OR s.SaltpanId = lp.SaltpanId)
                        AND ${gypsumStatusCond}
                        AND (@StartDate IS NULL OR ge.EntryDate >= @StartDate)
                        AND (@EndDate IS NULL OR ge.EntryDate <= @EndDate)), 0) AS GypsumMT,
              (
                (SELECT COUNT(*)
                 FROM dbo.PanDailyEntries e
                 INNER JOIN dbo.Saltpans s ON s.SaltpanId = e.SaltpanId
                 WHERE s.IsActive = 1 AND (s.PlotId = lp.PlotId OR s.SaltpanId = lp.SaltpanId)
                   AND e.IsDraft = 0
                   AND (e.IsPoisonCritical = 1 OR e.ValidationStatus IN ('CRITICAL', 'OUT OF RANGE', 'REJECTED', 'BELOW TARGET', 'ABOVE TARGET', 'INVALID')))
                +
                (SELECT COUNT(*)
                 FROM dbo.DailyPlotEntries dpe
                 WHERE dpe.PlotId = lp.PlotId AND dpe.IsDeleted = 0 AND dpe.IsInvalidData = 1)
                +
                (SELECT COUNT(*)
                 FROM dbo.ProductionAlerts pa
                 INNER JOIN dbo.Saltpans s ON s.SaltpanId = pa.SaltpanId
                 WHERE s.IsActive = 1 AND (s.PlotId = lp.PlotId OR s.SaltpanId = lp.SaltpanId)
                   AND pa.IsAcknowledged = 0 AND pa.Severity = 'CRITICAL')
                +
                (SELECT COUNT(*)
                 FROM dbo.Saltpans spipe
                 OUTER APPLY (
                   SELECT TOP 1 pi.AiStatus
                   FROM dbo.PanPipeInspections pi
                   WHERE pi.SaltpanId = spipe.SaltpanId
                     AND ISNULL(LTRIM(RTRIM(pi.PhotoUrl)), '') <> ''
                   ORDER BY pi.InspectionDate DESC, pi.InspectionId DESC
                 ) lpipe
                 WHERE spipe.IsActive = 1 AND (spipe.PlotId = lp.PlotId OR spipe.SaltpanId = lp.SaltpanId)
                   AND lpipe.AiStatus = 'DIRTY')
              ) AS InvalidCount,
              (
                (SELECT COUNT(*)
                 FROM dbo.PanDailyEntries e
                 INNER JOIN dbo.Saltpans s ON s.SaltpanId = e.SaltpanId
                 WHERE s.IsActive = 1 AND (s.PlotId = lp.PlotId OR s.SaltpanId = lp.SaltpanId)
                   AND e.IsDraft = 0
                   AND ISNULL(e.ApprovalStatus, 'SUBMITTED') IN ('SUBMITTED', 'PENDING', 'PENDING MANAGER REVIEW', 'UNDER_REVIEW', 'CORRECTION_REQUESTED'))
                +
                (SELECT COUNT(*)
                 FROM dbo.Approvals a
                 INNER JOIN dbo.Saltpans s ON s.SaltpanId = a.SaltpanId
                 WHERE s.IsActive = 1 AND (s.PlotId = lp.PlotId OR s.SaltpanId = lp.SaltpanId)
                   AND a.CurrentStatus IN ('SUBMITTED', 'UNDER_REVIEW', 'CORRECTION_REQUESTED'))
                +
                (SELECT COUNT(*)
                 FROM dbo.SaltProduction sp
                 INNER JOIN dbo.Saltpans s ON s.SaltpanId = sp.SaltpanId
                 WHERE s.IsActive = 1 AND (s.PlotId = lp.PlotId OR s.SaltpanId = lp.SaltpanId)
                   AND sp.Status IN ('SUBMITTED', 'PENDING'))
              ) AS UnapprovedCount,
              (
                (SELECT COUNT(*)
                 FROM dbo.ProductionAlerts pa
                 INNER JOIN dbo.Saltpans s ON s.SaltpanId = pa.SaltpanId
                 WHERE s.IsActive = 1 AND (s.PlotId = lp.PlotId OR s.SaltpanId = lp.SaltpanId)
                   AND pa.IsAcknowledged = 0 AND pa.Severity IN ('WARNING', 'MEDIUM', 'HIGH'))
              ) AS WarningAlertCount,
              (
                (SELECT COUNT(*)
                 FROM dbo.Machines m
                 OUTER APPLY (
                   SELECT TOP 1 ml.GivenForRepairCount, ml.IssueNotWorkingCount, ml.RepairStatus, ml.SaltpanId
                   FROM dbo.MachineDailyStatusLogs ml
                   WHERE ml.MachineId = m.MachineId
                   ORDER BY ml.EntryDate DESC, ml.StatusLogId DESC
                 ) latest
                 WHERE m.IsActive = 1
                   AND (
                     LTRIM(RTRIM(ISNULL(m.Location, ''))) = lp.LocationCode
                     OR latest.SaltpanId IN (SELECT s2.SaltpanId FROM dbo.Saltpans s2 WHERE s2.PlotId = lp.PlotId OR s2.SaltpanId = lp.SaltpanId)
                   )
                   AND (
                     m.MaintenanceStatus IN ('DUE_SOON', 'OVERDUE')
                     OR ISNULL(latest.GivenForRepairCount, 0) > 0
                     OR ISNULL(latest.IssueNotWorkingCount, 0) > 0
                     OR ISNULL(latest.RepairStatus, 'NONE') IN ('IN_REPAIR', 'PARTIALLY_REPAIRED')
                   ))
                +
                (SELECT COUNT(*)
                 FROM dbo.MaintenanceLogs mlog
                 INNER JOIN dbo.Equipment eq ON eq.EquipmentId = mlog.EquipmentId
                 LEFT JOIN dbo.Saltpans s ON s.SaltpanId = eq.SaltpanId
                 WHERE mlog.Status IN ('PENDING', 'IN_PROGRESS')
                   AND (s.PlotId = lp.PlotId OR s.SaltpanId = lp.SaltpanId OR LTRIM(RTRIM(ISNULL(eq.Location, ''))) = lp.LocationCode))
                +
                (SELECT COUNT(*)
                 FROM dbo.BreakdownRecords br
                 LEFT JOIN dbo.Equipment eq ON eq.EquipmentId = br.EquipmentId
                 LEFT JOIN dbo.Saltpans s ON s.SaltpanId = COALESCE(br.SaltpanId, eq.SaltpanId)
                 WHERE br.Status IN ('OPEN', 'IN_PROGRESS')
                   AND (s.PlotId = lp.PlotId OR s.SaltpanId = lp.SaltpanId OR LTRIM(RTRIM(ISNULL(eq.Location, ''))) = lp.LocationCode))
              ) AS MaintenanceIssueCount
       FROM dbo.LocationPlots lp
       WHERE lp.IsActive = 1
         AND (@LocationCode IS NULL OR lp.LocationCode = @LocationCode)
         ${supFilter}
       ORDER BY lp.LocationCode, lp.PlotOrder, lp.PlotId`,
      [
        { name: 'LocationCode', type: sql.NVarChar(40), value: locationCode },
        { name: 'StartDate', type: sql.Date, value: startDate },
        { name: 'EndDate', type: sql.Date, value: endDate },
      ]
    );

    const plots = (r.recordset || []).map((pl) => {
      const invalidCount = Number(pl.InvalidCount || 0);
      const unapprovedCount = Number(pl.UnapprovedCount || 0);
      const maintenanceCount = Number(pl.MaintenanceIssueCount || 0);
      const warningAlertCount = Number(pl.WarningAlertCount || 0);
      const warningsTotal = unapprovedCount + maintenanceCount + warningAlertCount;

      let plotHealthStatus = 'GREEN';
      const reasons = [];
      if (invalidCount > 0) {
        plotHealthStatus = 'RED';
        reasons.push(`Supervisor Invalidation (${invalidCount})`);
      } else if (warningsTotal > 0) {
        plotHealthStatus = 'YELLOW';
        if (unapprovedCount > 0) reasons.push(`Manager Unapproved (${unapprovedCount})`);
        if (maintenanceCount > 0) reasons.push(`Machinery Maint. (${maintenanceCount})`);
        if (warningAlertCount > 0) reasons.push(`Warnings (${warningAlertCount})`);
      } else {
        reasons.push('All OK');
      }

      return {
        ...pl,
        PlotHealthStatus: plotHealthStatus,
        StatusReason: reasons.join(' · '),
      };
    });
    if (includePans && plots.length > 0) {
      const todayParam = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.today || ''))
        ? String(req.query.today)
        : null;
      const pansRes = await executeQuery(
        `SELECT s.SaltpanId, s.PanNumber, s.PanName, s.Location, s.PanCategory, s.PlotId,
                s.PanWidthM, s.PanHeightM, s.VerticalLines, s.HorizontalLines,
                s.WaterLevelMinCm, s.WaterLevelMaxCm,
                s.Latitude, s.Longitude, s.GpsAccuracyM, s.GpsRegisteredAt,
                s.WaterSupplyDone, s.WaterSuppliedDate, s.ExpectedHarvestDate,
                s.LastIntervalEntryDate, s.NextIntervalDueDate,
                s.LastPipeInspectionDate, s.NextPipeInspectionDueDate, s.LatestPipeCondition,
                pipeLatest.InspectionId AS LatestPipeInspectionId,
                pipeLatest.InspectionMonth AS LatestPipeMonth,
                pipeLatest.PhotoUrl AS LatestPipePhotoUrl,
                pipeLatest.AiStatus AS LatestPipeAiStatus,
                pipeLatest.DirtPercentage AS LatestPipeDirtPct,
                pipeLatest.DetectedDetails AS LatestPipeDetails,
                pipeLatest.ActionRecommendation AS LatestPipeAction,
                le.PanEntryId AS LatestEntryId, le.EntryDate AS LatestEntryDate,
                ieToday.PanEntryId AS TodayIntervalEntryId,
                ieToday.EntryDate AS TodayIntervalEntryDate,
                ieLatest.PanWidthM AS SupWidthM, ieLatest.PanHeightM AS SupHeightM,
                ieLatest.TemperatureC AS LatestTemp,
                le.CompletedVerticalLines AS SupVertLines, le.CompletedHorizontalLines AS SupHorizLines,
                prevDaily.EntryDate AS PrevDailyLineDate,
                CASE
                  WHEN prevDaily.CompletedVerticalLines IS NOT NULL AND prevDaily.CompletedHorizontalLines IS NULL THEN 'VERTICAL'
                  WHEN prevDaily.CompletedHorizontalLines IS NOT NULL AND prevDaily.CompletedVerticalLines IS NULL THEN 'HORIZONTAL'
                  WHEN prevDaily.CompletedVerticalLines IS NOT NULL THEN 'VERTICAL'
                  WHEN prevDaily.CompletedHorizontalLines IS NOT NULL THEN 'HORIZONTAL'
                  ELSE NULL
                END AS PrevDailyLineType,
                le.HarvestedSaltMT AS LatestSaltMT, le.GypsumCollectedMT AS LatestGypsumMT,
                le.WaterInflowKL AS LatestWaterInflowKL, le.CurrentDegree AS LatestDensity,
                le.WaterLevelCm AS LatestWaterLevelCm, le.WaterDepth AS LatestWaterDepth,
                le.Remarks AS LatestRemarks,
                le.DensityPhotoUrl, le.TemperaturePhotoUrl,
                le.DensityPhotoLat, le.DensityPhotoLng, le.TemperaturePhotoLat, le.TemperaturePhotoLng,
                COALESCE(le.ValidationStatus, ieLatest.ValidationStatus) AS LatestValidationStatus,
                (SELECT STRING_AGG(CAST(pvr.RuleName + ': ' + pvr.ActualValue + ' (expected ' + ISNULL(pvr.ExpectedValue, '-') + ')' AS NVARCHAR(MAX)), '; ')
                 FROM dbo.ProductionValidationResults pvr
                 WHERE pvr.PanEntryId = le.PanEntryId AND pvr.Severity <> 'NORMAL') AS LatestInvalidFields
         FROM dbo.Saltpans s
         OUTER APPLY (
           SELECT TOP 1 *
           FROM dbo.PanDailyEntries e
           WHERE e.SaltpanId = s.SaltpanId AND e.IsDraft = 0 AND e.EntryType = 'DAILY'
             AND e.EntryDate = COALESCE(@TodayDate, CAST(GETDATE() AS DATE))
           ORDER BY e.CreatedAt DESC
         ) le
         OUTER APPLY (
           SELECT TOP 1 *
           FROM dbo.PanDailyEntries e2
           WHERE e2.SaltpanId = s.SaltpanId AND e2.IsDraft = 0 AND e2.EntryType = 'INTERVAL'
             AND e2.EntryDate = COALESCE(@TodayDate, CAST(GETDATE() AS DATE))
           ORDER BY e2.CreatedAt DESC
         ) ieToday
         OUTER APPLY (
           SELECT TOP 1 *
           FROM dbo.PanDailyEntries e3
           WHERE e3.SaltpanId = s.SaltpanId AND e3.IsDraft = 0 AND e3.EntryType = 'INTERVAL'
           ORDER BY e3.EntryDate DESC, e3.CreatedAt DESC
         ) ieLatest
         OUTER APPLY (
           SELECT TOP 1 ePrev.EntryDate, ePrev.CompletedVerticalLines, ePrev.CompletedHorizontalLines
           FROM dbo.PanDailyEntries ePrev
           WHERE ePrev.SaltpanId = s.SaltpanId
             AND ePrev.IsDraft = 0
             AND ePrev.EntryType = 'DAILY'
             AND ePrev.EntryDate < COALESCE(@TodayDate, CAST(GETDATE() AS DATE))
             AND (ePrev.CompletedVerticalLines IS NOT NULL OR ePrev.CompletedHorizontalLines IS NOT NULL)
           ORDER BY ePrev.EntryDate DESC, ePrev.CreatedAt DESC
         ) prevDaily
         OUTER APPLY (
           SELECT TOP 1 pi.*
           FROM dbo.PanPipeInspections pi
           WHERE pi.SaltpanId = s.SaltpanId
           ORDER BY pi.InspectionDate DESC, pi.InspectionId DESC
         ) pipeLatest
         WHERE s.IsActive = 1 AND s.PlotId IS NOT NULL AND s.PanCategory IN ('PATTHY', 'THEPPAM')
           AND (@LocationCode IS NULL OR s.Location = @LocationCode)
         ORDER BY s.PanCategory, s.SaltpanId`,
        [
          { name: 'LocationCode', type: sql.NVarChar(150), value: locationCode },
          { name: 'TodayDate', type: sql.Date, value: todayParam },
        ]
      );
      let s3DensityObjs = [];
      let s3PipeObjs = [];
      if (isS3Configured()) {
        [s3DensityObjs, s3PipeObjs] = await Promise.all([
          listFolderObjects('density').catch(() => []),
          listFolderObjects('pipe').catch(() => []),
        ]);
      }
      const map = {};
      for (const rawPan of pansRes.recordset) {
        const sid = Number(rawPan.SaltpanId || 0);
        const latestDateIso = rawPan.LatestEntryDate instanceof Date
          ? rawPan.LatestEntryDate.toISOString().slice(0, 10)
          : (rawPan.LatestEntryDate ? String(rawPan.LatestEntryDate).slice(0, 10) : null);
        const s3Pipe = s3PipeObjs.find((o) => o.saltpanId === sid && o.kind !== 'cleaned') || null;
        const s3Dens = latestDateIso
          ? (s3DensityObjs.find((o) => o.saltpanId === sid && o.kind === 'density' && o.entryDate === latestDateIso) || null)
          : null;
        const s3Temp = latestDateIso
          ? (s3DensityObjs.find((o) => o.saltpanId === sid && o.kind === 'temperature' && o.entryDate === latestDateIso) || null)
          : null;
        const latestPipeUrl = rawPan.LatestPipePhotoUrl || s3Pipe?.url || null;
        const pan = {
          ...rawPan,
          LatestPipePhotoUrl: latestPipeUrl,
          DensityPhotoUrl: rawPan.DensityPhotoUrl || s3Dens?.url || null,
          TemperaturePhotoUrl: rawPan.TemperaturePhotoUrl || s3Temp?.url || null,
        };
        if (!map[pan.PlotId]) map[pan.PlotId] = [];
        map[pan.PlotId].push(pan);
      }
      for (const pl of plots) {
        pl.pans = map[pl.PlotId] || [];
      }
    }

    res.json({ success: true, data: plots });
  } catch (err) {
    next(err);
  }
}

async function getPanRecords(req, res, next) {
  try {
    const saltpanId = parseInt(req.params.saltpanId, 10);
    const [panRes, entriesRes, pipeRes] = await Promise.all([
      executeQuery(
        `SELECT SaltpanId, PanNumber, PanName, Location, PanCategory, PlotId,
                PanWidthM, PanHeightM, VerticalLines, HorizontalLines,
                WaterLevelMinCm, WaterLevelMaxCm,
                Latitude, Longitude, GpsAccuracyM, GpsRegisteredAt,
                LastIntervalEntryDate, NextIntervalDueDate,
                LastPipeInspectionDate, NextPipeInspectionDueDate, LatestPipeCondition
         FROM dbo.Saltpans WHERE SaltpanId = @SaltpanId`,
        [{ name: 'SaltpanId', type: sql.Int, value: saltpanId }]
      ),
      executeQuery(
        `SELECT e.*, u.FullName AS SupervisorName,
                (SELECT STRING_AGG(CAST(pvr.RuleName + ': ' + pvr.ActualValue + ' (expected ' + ISNULL(pvr.ExpectedValue, '-') + ')' AS NVARCHAR(MAX)), '; ')
                 FROM dbo.ProductionValidationResults pvr
                 WHERE pvr.PanEntryId = e.PanEntryId AND pvr.Severity <> 'NORMAL') AS InvalidFields
         FROM dbo.PanDailyEntries e
         LEFT JOIN dbo.Users u ON u.UserId = e.SupervisorId
         WHERE e.SaltpanId = @SaltpanId
         ORDER BY e.EntryDate DESC, e.CreatedAt DESC`,
        [{ name: 'SaltpanId', type: sql.Int, value: saltpanId }]
      ),
      executeQuery(
        `SELECT TOP 24 p.*, u.FullName AS UploadedByName
         FROM dbo.PanPipeInspections p
         LEFT JOIN dbo.Users u ON u.UserId = p.UploadedBy
         WHERE p.SaltpanId = @SaltpanId
         ORDER BY p.InspectionDate DESC, p.InspectionId DESC`,
        [{ name: 'SaltpanId', type: sql.Int, value: saltpanId }]
      ),
    ]);

    const [records, pipeInspections] = await Promise.all([
      enrichEntriesWithS3Photos(entriesRes.recordset || []),
      enrichPipeInspectionsWithS3Photos(pipeRes.recordset || []),
    ]);

    res.json({
      success: true,
      data: {
        pan: panRes.recordset[0] || null,
        records,
        pipeInspections,
      },
    });
  } catch (err) {
    next(err);
  }
}

async function createPanData(req, res, next) {
  try {
    const {
      locationCode,
      plotName,
      patthyCount = 0,
      theppamCount = 0,
      theppamGroupCode = null,
      areaType = 'PATTHY_AND_THEPPAM',
      remarks = null,
      generateIndividualPans = true,
    } = req.body;

    if (!locationCode || !plotName) {
      throw new ApiError(400, 'locationCode and plotName are required');
    }

    const pCount = Number(patthyCount || 0);
    const tCount = theppamCount === '' || theppamCount === null || theppamCount === undefined ? null : Number(theppamCount);
    const cleanLoc = String(locationCode).trim();
    const cleanPlot = String(plotName).trim();
    const codeSlug = `${cleanLoc}-${cleanPlot.replace(/[^A-Za-z0-9]+/g, '').toUpperCase()}`.slice(0, 26);

    const created = await withTransaction(async (tx, s) => {
      const uniq = `${Date.now().toString().slice(-4)}${Math.floor(Math.random() * 90 + 10)}`;

      // Check if LocationCode + PlotName already exists (active or previously deleted/inactive)
      const existingPlotRes = await new s.Request(tx)
        .input('LocationCode', s.NVarChar(40), cleanLoc)
        .input('PlotName', s.NVarChar(80), cleanPlot)
        .query(`SELECT TOP 1 * FROM dbo.LocationPlots WHERE LocationCode = @LocationCode AND PlotName = @PlotName`);
      const existingPlot = existingPlotRes.recordset[0] || null;

      let saltpanId = existingPlot?.SaltpanId || null;
      if (saltpanId) {
        await new s.Request(tx)
          .input('SaltpanId', s.Int, saltpanId)
          .input('PanName', s.NVarChar(120), `${cleanLoc} - ${cleanPlot}`)
          .input('Location', s.NVarChar(150), cleanLoc)
          .input('Remarks', s.NVarChar(500), `Patthy: ${pCount}, Theppam: ${tCount ?? 0}${theppamGroupCode ? ` (Group: ${theppamGroupCode})` : ''}`)
          .query(`
            UPDATE dbo.Saltpans
            SET PanName = @PanName, Location = @Location, PanCategory = 'PLOT_MASTER',
                Remarks = @Remarks, Status = 'ACTIVE', IsActive = 1, UpdatedAt = SYSUTCDATETIME()
            WHERE SaltpanId = @SaltpanId
          `);
      } else {
        const panNumber = `${codeSlug}-${uniq}`.slice(0, 30);
        const panRes = await new s.Request(tx)
          .input('PanNumber', s.NVarChar(30), panNumber)
          .input('PanName', s.NVarChar(120), `${cleanLoc} - ${cleanPlot}`)
          .input('Location', s.NVarChar(150), cleanLoc)
          .input('Remarks', s.NVarChar(500), `Patthy: ${pCount}, Theppam: ${tCount ?? 0}${theppamGroupCode ? ` (Group: ${theppamGroupCode})` : ''}`)
          .query(`
            INSERT INTO dbo.Saltpans (
              PanNumber, PanName, AreaAcres, AreaHectares, PanType, CapacityKL,
              CurrentWaterLevelCm, CurrentWaterVolKL, Location, PanCategory, Status, OpeningDate, Remarks, IsActive
            )
            OUTPUT INSERTED.SaltpanId
            VALUES (
              @PanNumber, @PanName, 1.0, 0.4047, 'COMBINED', 1000,
              0, 0, @Location, 'PLOT_MASTER', 'ACTIVE', '2020-01-01', @Remarks, 1
            )
          `);
        saltpanId = panRes.recordset[0].SaltpanId;
      }

      // 2. Insert or reactivate/update LocationPlots row
      let plot;
      if (existingPlot) {
        const updPlotRes = await new s.Request(tx)
          .input('PlotId', s.Int, existingPlot.PlotId)
          .input('AreaType', s.NVarChar(30), areaType)
          .input('PatthyCount', s.Int, pCount)
          .input('TheppamCount', s.Int, tCount)
          .input('TheppamGroupCode', s.NVarChar(50), theppamGroupCode || null)
          .input('HasTheppamData', s.Bit, tCount !== null && tCount > 0 ? 1 : 0)
          .input('SaltpanId', s.Int, saltpanId)
          .input('Remarks', s.NVarChar(500), remarks)
          .query(`
            UPDATE dbo.LocationPlots
            SET AreaType = @AreaType, PatthyCount = @PatthyCount, TheppamCount = @TheppamCount,
                TheppamGroupCode = @TheppamGroupCode, HasTheppamData = @HasTheppamData,
                SaltpanId = @SaltpanId, Remarks = @Remarks, IsActive = 1, UpdatedAt = SYSUTCDATETIME()
            OUTPUT INSERTED.*
            WHERE PlotId = @PlotId
          `);
        plot = updPlotRes.recordset[0];

        // Deactivate previous child pans before generating the updated set
        await new s.Request(tx)
          .input('PlotId', s.Int, plot.PlotId)
          .query(`UPDATE dbo.Saltpans SET IsActive = 0, Status = 'INACTIVE' WHERE PlotId = @PlotId AND PanCategory IN ('PATTHY', 'THEPPAM')`);
      } else {
        const plotRes = await new s.Request(tx)
          .input('LocationCode', s.NVarChar(40), cleanLoc)
          .input('LocationName', s.NVarChar(100), cleanLoc)
          .input('PlotName', s.NVarChar(80), cleanPlot)
          .input('AreaType', s.NVarChar(30), areaType)
          .input('PatthyCount', s.Int, pCount)
          .input('TheppamCount', s.Int, tCount)
          .input('TheppamGroupCode', s.NVarChar(50), theppamGroupCode || null)
          .input('HasTheppamData', s.Bit, tCount !== null && tCount > 0 ? 1 : 0)
          .input('SaltpanId', s.Int, saltpanId)
          .input('Remarks', s.NVarChar(500), remarks)
          .query(`
            INSERT INTO dbo.LocationPlots (
              LocationCode, LocationName, PlotName, PlotOrder, AreaType,
              PatthyCount, TheppamCount, TheppamGroupCode, HasTheppamData, SaltpanId, Remarks, IsActive
            )
            OUTPUT INSERTED.*
            VALUES (
              @LocationCode, @LocationName, @PlotName, 1, @AreaType,
              @PatthyCount, @TheppamCount, @TheppamGroupCode, @HasTheppamData, @SaltpanId, @Remarks, 1
            )
          `);
        plot = plotRes.recordset[0];
      }

      await new s.Request(tx)
        .input('SaltpanId', s.Int, saltpanId)
        .input('PlotId', s.Int, plot.PlotId)
        .query(`UPDATE dbo.Saltpans SET PlotId = @PlotId WHERE SaltpanId = @SaltpanId`);

      // 3. Optionally auto-generate numbered PAT-01..N and THP-01..N pans in fast batches
      if (generateIndividualPans) {
        const prefix = `${cleanLoc}-${cleanPlot.replace(/[^A-Za-z0-9]+/g, '').toUpperCase().slice(0, 5)}`.slice(0, 12);
        const batchItems = [];
        for (let i = 1; i <= pCount; i++) {
          const num = String(i).padStart(2, '0');
          batchItems.push({
            panNumber: `${prefix}-P${num}-${plot.PlotId}-${uniq.slice(-3)}`.slice(0, 30),
            panName: `${cleanLoc} ${cleanPlot} Patthy ${num}`,
            panType: 'CRYSTALLIZER',
            panCategory: 'PATTHY',
          });
        }
        for (let i = 1; i <= (tCount || 0); i++) {
          const num = String(i).padStart(2, '0');
          batchItems.push({
            panNumber: `${prefix}-T${num}-${plot.PlotId}-${uniq.slice(-3)}`.slice(0, 30),
            panName: `${cleanLoc} ${cleanPlot} Theppam ${num}`,
            panType: 'EVAPORATION',
            panCategory: 'THEPPAM',
          });
        }

        const CHUNK_SIZE = 100;
        for (let start = 0; start < batchItems.length; start += CHUNK_SIZE) {
          const chunk = batchItems.slice(start, start + CHUNK_SIZE);
          const reqBatch = new s.Request(tx)
            .input('Location', s.NVarChar(150), cleanLoc)
            .input('PlotId', s.Int, plot.PlotId);
          const valuesSql = chunk.map((item, idx) => {
            reqBatch.input(`pn${idx}`, s.NVarChar(30), item.panNumber);
            reqBatch.input(`nm${idx}`, s.NVarChar(120), item.panName);
            reqBatch.input(`pt${idx}`, s.NVarChar(30), item.panType);
            reqBatch.input(`pc${idx}`, s.NVarChar(30), item.panCategory);
            return `(@pn${idx}, @nm${idx}, 1.0, 0.4047, @pt${idx}, 1000, 0, 0, @Location, @PlotId, @pc${idx}, 'ACTIVE', '2020-01-01', 1)`;
          }).join(',\n');

          await reqBatch.query(`
            INSERT INTO dbo.Saltpans (
              PanNumber, PanName, AreaAcres, AreaHectares, PanType, CapacityKL,
              CurrentWaterLevelCm, CurrentWaterVolKL, Location, PlotId, PanCategory, Status, OpeningDate, IsActive
            )
            VALUES ${valuesSql};
          `);
        }
      }

      await logAudit({
        transaction: tx,
        userId: req.user.userId,
        username: req.user.username,
        action: 'CREATE_PAN_DATA',
        module: 'LocationPlots',
        recordId: plot.PlotId,
        newValue: plot,
        ipAddress: req.clientIp,
      });

      return plot;
    });

    res.status(201).json({ success: true, data: created, message: 'Pan data added successfully' });
  } catch (err) {
    next(err);
  }
}

async function deletePanData(req, res, next) {
  try {
    const plotId = parseInt(req.params.plotId, 10);
    await withTransaction(async (tx, s) => {
      await new s.Request(tx)
        .input('PlotId', s.Int, plotId)
        .query(`UPDATE dbo.LocationPlots SET IsActive = 0, UpdatedAt = SYSUTCDATETIME() WHERE PlotId = @PlotId`);

      await new s.Request(tx)
        .input('PlotId', s.Int, plotId)
        .query(`UPDATE dbo.Saltpans SET IsActive = 0, Status = 'INACTIVE', UpdatedAt = SYSUTCDATETIME() WHERE PlotId = @PlotId OR SaltpanId IN (SELECT SaltpanId FROM dbo.LocationPlots WHERE PlotId = @PlotId AND SaltpanId IS NOT NULL)`);

      await logAudit({
        transaction: tx,
        userId: req.user.userId,
        username: req.user.username,
        action: 'DELETE_PAN_DATA',
        module: 'LocationPlots',
        recordId: plotId,
        ipAddress: req.clientIp,
      });
    });
    res.json({ success: true, message: 'Pan data deleted' });
  } catch (err) {
    next(err);
  }
}

async function updatePanDimensions(req, res, next) {
  try {
    const saltpanId = parseInt(req.params.saltpanId, 10);
    const {
      panWidthM,
      panHeightM,
      verticalLines = null,
      horizontalLines = null,
      waterLevelMinCm = null,
      waterLevelMaxCm = null,
      applyToPlot = false,
    } = req.body;
    const w = Number(panWidthM);
    const h = Number(panHeightM);
    let vLines = verticalLines !== '' && verticalLines !== null && verticalLines !== undefined ? parseInt(verticalLines, 10) : null;
    let hLines = horizontalLines !== '' && horizontalLines !== null && horizontalLines !== undefined ? parseInt(horizontalLines, 10) : null;
    const wlMin = waterLevelMinCm !== '' && waterLevelMinCm !== null && waterLevelMinCm !== undefined ? Number(waterLevelMinCm) : null;
    const wlMax = waterLevelMaxCm !== '' && waterLevelMaxCm !== null && waterLevelMaxCm !== undefined ? Number(waterLevelMaxCm) : null;

    if (!Number.isFinite(w) || w <= 0 || !Number.isFinite(h) || h <= 0) {
      throw new ApiError(400, 'Valid positive Width and Height are required');
    }
    if (wlMin !== null && (!Number.isFinite(wlMin) || wlMin < 0)) {
      throw new ApiError(400, 'Water level minimum must be 0 or greater');
    }
    if (wlMax !== null && (!Number.isFinite(wlMax) || wlMax < 0)) {
      throw new ApiError(400, 'Water level maximum must be 0 or greater');
    }
    if (wlMin !== null && wlMax !== null && wlMin > wlMax) {
      throw new ApiError(400, 'Water level minimum cannot exceed water level maximum');
    }

    await withTransaction(async (tx, s) => {
      const panRes = await new s.Request(tx)
        .input('SaltpanId', s.Int, saltpanId)
        .query(`SELECT PlotId, PanCategory FROM dbo.Saltpans WHERE SaltpanId = @SaltpanId`);
      const pan = panRes.recordset[0];
      if (!pan) throw new ApiError(404, 'Saltpan not found');

      if (pan.PanCategory === 'THEPPAM') {
        vLines = null;
        hLines = null;
      }

      let targetSaltpanIds = [saltpanId];
      if (applyToPlot && pan.PlotId) {
        const grpRes = await new s.Request(tx)
          .input('PlotId', s.Int, pan.PlotId)
          .input('PanCategory', s.NVarChar(30), pan.PanCategory)
          .input('W', s.Decimal(10, 2), w)
          .input('H', s.Decimal(10, 2), h)
          .input('VL', s.Int, vLines)
          .input('HL', s.Int, hLines)
          .input('WLMin', s.Decimal(10, 2), wlMin)
          .input('WLMax', s.Decimal(10, 2), wlMax)
          .query(`
            UPDATE dbo.Saltpans
            SET PanWidthM = @W, PanHeightM = @H, VerticalLines = @VL, HorizontalLines = @HL,
                WaterLevelMinCm = @WLMin, WaterLevelMaxCm = @WLMax, UpdatedAt = SYSUTCDATETIME()
            OUTPUT INSERTED.SaltpanId
            WHERE PlotId = @PlotId AND PanCategory = @PanCategory AND IsActive = 1
          `);
        targetSaltpanIds = grpRes.recordset.map((r) => r.SaltpanId);
      } else {
        await new s.Request(tx)
          .input('SaltpanId', s.Int, saltpanId)
          .input('W', s.Decimal(10, 2), w)
          .input('H', s.Decimal(10, 2), h)
          .input('VL', s.Int, vLines)
          .input('HL', s.Int, hLines)
          .input('WLMin', s.Decimal(10, 2), wlMin)
          .input('WLMax', s.Decimal(10, 2), wlMax)
          .query(`
            UPDATE dbo.Saltpans
            SET PanWidthM = @W, PanHeightM = @H, VerticalLines = @VL, HorizontalLines = @HL,
                WaterLevelMinCm = @WLMin, WaterLevelMaxCm = @WLMax, UpdatedAt = SYSUTCDATETIME()
            WHERE SaltpanId = @SaltpanId
          `);
      }

      if (wlMin !== null || wlMax !== null) {
        const panCat = ['PUMP', 'PATTHY', 'THEPPAM', 'CRYSTALLIZER'].includes(pan.PanCategory) ? pan.PanCategory : 'OTHER';
        for (const sid of targetSaltpanIds) {
          const updTgt = await new s.Request(tx)
            .input('SaltpanId', s.Int, sid)
            .input('WLMin', s.Decimal(10, 2), wlMin)
            .input('WLMax', s.Decimal(10, 2), wlMax)
            .input('UpdatedBy', s.Int, req.user.userId)
            .query(`
              UPDATE dbo.PanTargets
              SET WaterLevelMinCm = @WLMin, WaterLevelMaxCm = @WLMax, UpdatedBy = @UpdatedBy, UpdatedAt = SYSUTCDATETIME()
              WHERE SaltpanId = @SaltpanId AND IsActive = 1
            `);
          if (updTgt.rowsAffected[0] === 0) {
            await new s.Request(tx)
              .input('SaltpanId', s.Int, sid)
              .input('PanCategory', s.NVarChar(30), panCat)
              .input('WLMin', s.Decimal(10, 2), wlMin)
              .input('WLMax', s.Decimal(10, 2), wlMax)
              .input('CreatedBy', s.Int, req.user.userId)
              .query(`
                INSERT INTO dbo.PanTargets (SaltpanId, PanCategory, WaterLevelMinCm, WaterLevelMaxCm, IsActive, CreatedBy)
                VALUES (@SaltpanId, @PanCategory, @WLMin, @WLMax, 1, @CreatedBy)
              `);
          }
        }
      }
    });

    res.json({
      success: true,
      message: 'Dimensions & targets updated',
      data: {
        saltpanId,
        panWidthM: w,
        panHeightM: h,
        verticalLines: vLines,
        horizontalLines: hLines,
        waterLevelMinCm: wlMin,
        waterLevelMaxCm: wlMax,
      },
    });
  } catch (err) {
    next(err);
  }
}

async function deleteAllPanData(req, res, next) {
  try {
    await withTransaction(async (tx, s) => {
      await new s.Request(tx).query(`
        UPDATE dbo.LocationPlots SET IsActive = 0, UpdatedAt = SYSUTCDATETIME() WHERE IsActive = 1;
        UPDATE dbo.Saltpans SET IsActive = 0, Status = 'INACTIVE', UpdatedAt = SYSUTCDATETIME() WHERE IsActive = 1;
      `);
      await logAudit({
        transaction: tx,
        userId: req.user.userId,
        username: req.user.username,
        action: 'DELETE_ALL_PAN_DATA',
        module: 'LocationPlots',
        recordId: 0,
        ipAddress: req.clientIp,
      });
    });
    res.json({ success: true, message: 'All pan data cleared' });
  } catch (err) {
    next(err);
  }
}

async function updatePanGps(req, res, next) {
  try {
    const saltpanId = parseInt(req.params.saltpanId, 10);
    const lat = Number(req.body.latitude);
    const lng = Number(req.body.longitude);
    const accuracyM = req.body.accuracyM !== undefined && req.body.accuracyM !== null && req.body.accuracyM !== ''
      ? Number(req.body.accuracyM)
      : null;
    const expectedLocation = req.body.locationCode ? String(req.body.locationCode).trim() : null;
    const expectedPlotId = req.body.plotId ? parseInt(req.body.plotId, 10) : null;

    // 1. Validate latitude & longitude values
    if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180 || (lat === 0 && lng === 0)) {
      throw new ApiError(400, 'Valid non-zero latitude and longitude are required');
    }

    // 2. Validate Pan ID exists & verify Area / Section association
    const panRes = await executeQuery(
      `SELECT SaltpanId, PanNumber, Location, PlotId, Latitude, Longitude
       FROM dbo.Saltpans WHERE SaltpanId = @SaltpanId AND IsActive = 1`,
      [{ name: 'SaltpanId', type: sql.Int, value: saltpanId }]
    );
    const pan = panRes.recordset[0];
    if (!pan) {
      throw new ApiError(404, `Pan ID ${saltpanId} does not exist or is inactive`);
    }
    if (!pan.Location || !pan.PlotId) {
      throw new ApiError(400, 'Pan must be associated with a valid Area and Section/Plot before registering GPS');
    }
    if (expectedLocation && pan.Location !== expectedLocation) {
      throw new ApiError(400, `Area mismatch: Pan belongs to ${pan.Location}, not ${expectedLocation}`);
    }
    if (expectedPlotId && pan.PlotId !== expectedPlotId) {
      throw new ApiError(400, 'Section/Plot mismatch for this Pan ID');
    }

    // 3. Prevent duplicate GPS registration on this Pan ID or identical coordinates on another Pan ID
    if (pan.Latitude != null && pan.Longitude != null) {
      throw new ApiError(409, `Duplicate registration: GPS is already registered for ${pan.PanNumber}`);
    }
    const dupCoordRes = await executeQuery(
      `SELECT TOP 1 PanNumber FROM dbo.Saltpans
       WHERE IsActive = 1 AND SaltpanId <> @SaltpanId AND Latitude = @Lat AND Longitude = @Lng`,
      [
        { name: 'SaltpanId', type: sql.Int, value: saltpanId },
        { name: 'Lat', type: sql.Decimal(10, 7), value: lat },
        { name: 'Lng', type: sql.Decimal(10, 7), value: lng },
      ]
    );
    if (dupCoordRes.recordset[0]) {
      throw new ApiError(409, `Duplicate GPS coordinates: already registered to ${dupCoordRes.recordset[0].PanNumber}`);
    }

    // 4. Flag missing or inaccurate accuracy (> 50 metres)
    const isInaccurate = accuracyM === null || !Number.isFinite(accuracyM) || accuracyM > 50;

    await executeQuery(
      `UPDATE dbo.Saltpans
       SET Latitude = @Lat,
           Longitude = @Lng,
           GpsAccuracyM = @Acc,
           GpsRegisteredAt = SYSUTCDATETIME(),
           GpsRegisteredBy = @UserId,
           UpdatedAt = SYSUTCDATETIME()
       WHERE SaltpanId = @SaltpanId`,
      [
        { name: 'SaltpanId', type: sql.Int, value: saltpanId },
        { name: 'Lat', type: sql.Decimal(10, 7), value: lat },
        { name: 'Lng', type: sql.Decimal(10, 7), value: lng },
        { name: 'Acc', type: sql.Decimal(8, 2), value: accuracyM },
        { name: 'UserId', type: sql.Int, value: req.user.userId },
      ]
    );

    if (isInaccurate) {
      const msg = `GPS Accuracy Flag on ${pan.Location} / ${pan.PanNumber}: accuracy is ${accuracyM ?? 'missing'}m (>50m threshold).`;
      await executeQuery(
        `INSERT INTO dbo.ProductionAlerts (SaltpanId, AlertType, Severity, Title, Message)
         VALUES (@SaltpanId, 'INACCURATE_GPS', 'WARNING', 'Inaccurate GPS Coordinates', @Msg);
         INSERT INTO dbo.Notifications (RoleTarget, Title, Message, NotificationType, RelatedModule, RelatedRecordId)
         VALUES ('MANAGER', 'Inaccurate GPS Coordinates', @Msg, 'GPS_VALIDATION', 'Saltpans', @SaltpanId),
                ('MD', 'Inaccurate GPS Coordinates', @Msg, 'GPS_VALIDATION', 'Saltpans', @SaltpanId);`,
        [
          { name: 'SaltpanId', type: sql.Int, value: saltpanId },
          { name: 'Msg', type: sql.NVarChar(1000), value: msg },
        ]
      );
    }

    res.json({
      success: true,
      message: isInaccurate
        ? 'GPS registered with INACCURATE warning (>50m); Manager & MD notified.'
        : 'GPS Location registered against Pan ID',
      data: { saltpanId, latitude: lat, longitude: lng, accuracyM, isInaccurate },
    });
  } catch (err) {
    next(err);
  }
}

async function getSaltPanGrid(req, res, next) {
  try {
    const entryDate = req.query.date || new Date().toISOString().slice(0, 10);
    const startDate = (req.query.startDate || '').trim() || null;
    const endDate = (req.query.endDate || '').trim() || null;
    const area = (req.query.area || '').trim() || null;
    const sectionId = req.query.sectionId ? parseInt(req.query.sectionId, 10) : null;
    const panCategory = (req.query.panCategory || '').trim() || null;
    const statusFilter = (req.query.status || '').trim().toUpperCase() || null;
    const search = (req.query.search || '').trim() || null;
    const page = Math.max(1, parseInt(req.query.page || '1', 10));
    const limit = Math.min(500, Math.max(12, parseInt(req.query.limit || '240', 10)));
    const offset = (page - 1) * limit;

    const isMd = req.user?.role === 'MD';
    const gridSaltStatus = isMd ? "sp.Status = 'APPROVED'" : "sp.Status <> 'REJECTED'";
    const gridGypsumStatus = isMd ? "ge.Status = 'APPROVED'" : "ge.Status <> 'REJECTED'";

    const assignedIds = (req.user?.assignedSaltpanIds || []).map(Number).filter(Boolean);
    let roleScopeClause = '1 = 1';
    if (req.user?.role === 'SUPERVISOR') {
      roleScopeClause = assignedIds.length > 0 ? `s.SaltpanId IN (${assignedIds.join(',')})` : '1 = 0';
    } else if ((req.user?.role === 'MANAGER' || req.user?.role === 'PA') && assignedIds.length > 0) {
      roleScopeClause = `s.SaltpanId IN (${assignedIds.join(',')})`;
    }

    const baseCte = `
      WITH PanGridBase AS (
        SELECT
          s.SaltpanId,
          s.PanNumber,
          s.PanName,
          s.Location AS AreaId,
          lp.PlotId AS SectionId,
          ISNULL(lp.PlotName, 'General') AS SectionName,
          lp.PlotOrder,
          ISNULL(s.PanCategory, s.PanType) AS PanCategory,
          s.AreaAcres,
          s.AreaHectares,
          s.PanWidthM,
          s.PanHeightM,
          s.VerticalLines,
          s.HorizontalLines,
          s.CurrentWaterLevelCm,
          s.CurrentWaterVolKL,
          s.WaterSupplyDone,
          s.WaterSuppliedDate,
          s.ExpectedHarvestDate,
          s.Latitude,
          s.Longitude,
          s.Status AS MasterStatus,
          le.PanEntryId AS LatestEntryId,
          le.EntryDate AS LatestEntryDate,
          le.CurrentDegree AS LatestDensityBe,
          le.WaterLevelCm AS LatestWaterLevelCm,
          le.TemperatureC AS LatestTempC,
          le.HarvestedSaltMT AS LatestSaltMT,
          le.GypsumCollectedMT AS LatestGypsumMT,
          ISNULL((SELECT SUM(ISNULL(sp.ProductionQuantityMT, 0))
                  FROM dbo.SaltProduction sp
                  WHERE sp.SaltpanId = s.SaltpanId AND ${gridSaltStatus}
                    AND (@StartDate IS NULL OR sp.ProductionDate >= @StartDate)
                    AND (@EndDate IS NULL OR sp.ProductionDate <= @EndDate)), 0) AS TotalSaltMT,
          ISNULL((SELECT SUM(ISNULL(sp.HarvestedQuantityMT, 0))
                  FROM dbo.SaltProduction sp
                  WHERE sp.SaltpanId = s.SaltpanId AND ${gridSaltStatus}
                    AND (@StartDate IS NULL OR sp.ProductionDate >= @StartDate)
                    AND (@EndDate IS NULL OR sp.ProductionDate <= @EndDate)), 0) AS TotalHarvestedMT,
          ISNULL((SELECT SUM(ISNULL(ge.CollectedQuantityMT, 0))
                  FROM dbo.GypsumEntries ge
                  WHERE ge.SaltpanId = s.SaltpanId AND ${gridGypsumStatus}
                    AND (@StartDate IS NULL OR ge.EntryDate >= @StartDate)
                    AND (@EndDate IS NULL OR ge.EntryDate <= @EndDate)), 0) AS TotalGypsumMT,
          le.ValidationStatus,
          le.ApprovalStatus,
          le.HarvestingStatus,
          le.IsDraft,
          le.IsPoisonCritical,
          ISNULL(al.ActiveAlerts, 0) AS ActiveAlertCount,
          pipeLatest.AiStatus AS LatestPipeAiStatus,
          pipeLatest.PhotoUrl AS LatestPipePhotoUrl,
          pipeLatest.DirtPercentage AS LatestPipeDirtPct,
          (
            CASE WHEN EXISTS (
              SELECT 1 FROM dbo.PanDailyEntries e2
              WHERE e2.SaltpanId = s.SaltpanId AND e2.IsDraft = 0
                AND (e2.IsPoisonCritical = 1 OR e2.ValidationStatus IN ('CRITICAL', 'OUT OF RANGE', 'REJECTED', 'BELOW TARGET', 'ABOVE TARGET', 'INVALID'))
            ) THEN 1 ELSE 0 END
            +
            CASE WHEN EXISTS (
              SELECT 1 FROM dbo.ProductionAlerts pa2
              WHERE pa2.SaltpanId = s.SaltpanId AND pa2.IsAcknowledged = 0 AND pa2.Severity = 'CRITICAL'
            ) THEN 1 ELSE 0 END
            +
            CASE WHEN pipeLatest.AiStatus = 'DIRTY' THEN 1 ELSE 0 END
          ) AS PanInvalidCount,
          (
            CASE WHEN EXISTS (
              SELECT 1 FROM dbo.PanDailyEntries e3
              WHERE e3.SaltpanId = s.SaltpanId AND e3.IsDraft = 0
                AND ISNULL(e3.ApprovalStatus, 'SUBMITTED') IN ('SUBMITTED', 'PENDING', 'PENDING MANAGER REVIEW', 'UNDER_REVIEW', 'CORRECTION_REQUESTED')
            ) THEN 1 ELSE 0 END
            +
            CASE WHEN EXISTS (
              SELECT 1 FROM dbo.Approvals a2
              WHERE a2.SaltpanId = s.SaltpanId AND a2.CurrentStatus IN ('SUBMITTED', 'UNDER_REVIEW', 'CORRECTION_REQUESTED')
            ) THEN 1 ELSE 0 END
            +
            CASE WHEN EXISTS (
              SELECT 1 FROM dbo.SaltProduction sp2
              WHERE sp2.SaltpanId = s.SaltpanId AND sp2.Status IN ('SUBMITTED', 'PENDING')
            ) THEN 1 ELSE 0 END
            +
            CASE WHEN EXISTS (
              SELECT 1 FROM dbo.ProductionAlerts pa3
              WHERE pa3.SaltpanId = s.SaltpanId AND pa3.IsAcknowledged = 0 AND pa3.Severity IN ('WARNING', 'MEDIUM', 'HIGH')
            ) THEN 1 ELSE 0 END
            +
            CASE WHEN s.Status IN ('MAINTENANCE', 'BREAKDOWN') OR EXISTS (
              SELECT 1 FROM dbo.BreakdownRecords br2
              WHERE br2.SaltpanId = s.SaltpanId AND br2.Status IN ('OPEN', 'IN_PROGRESS')
            ) OR EXISTS (
              SELECT 1 FROM dbo.MaintenanceLogs ml2
              INNER JOIN dbo.Equipment eq2 ON eq2.EquipmentId = ml2.EquipmentId
              WHERE eq2.SaltpanId = s.SaltpanId AND ml2.Status IN ('PENDING', 'IN_PROGRESS')
            ) THEN 1 ELSE 0 END
          ) AS PanWarningCount,
          CASE
            WHEN pipeLatest.AiStatus = 'DIRTY'
              OR EXISTS (
              SELECT 1 FROM dbo.PanDailyEntries e2
              WHERE e2.SaltpanId = s.SaltpanId AND e2.IsDraft = 0
                AND (e2.IsPoisonCritical = 1 OR e2.ValidationStatus IN ('CRITICAL', 'OUT OF RANGE', 'REJECTED', 'BELOW TARGET', 'ABOVE TARGET', 'INVALID'))
            ) OR EXISTS (
              SELECT 1 FROM dbo.ProductionAlerts pa2
              WHERE pa2.SaltpanId = s.SaltpanId AND pa2.IsAcknowledged = 0 AND pa2.Severity = 'CRITICAL'
            ) THEN 'RED'
            WHEN EXISTS (
              SELECT 1 FROM dbo.PanDailyEntries e3
              WHERE e3.SaltpanId = s.SaltpanId AND e3.IsDraft = 0
                AND ISNULL(e3.ApprovalStatus, 'SUBMITTED') IN ('SUBMITTED', 'PENDING', 'PENDING MANAGER REVIEW', 'UNDER_REVIEW', 'CORRECTION_REQUESTED')
            ) OR EXISTS (
              SELECT 1 FROM dbo.Approvals a2
              WHERE a2.SaltpanId = s.SaltpanId AND a2.CurrentStatus IN ('SUBMITTED', 'UNDER_REVIEW', 'CORRECTION_REQUESTED')
            ) OR EXISTS (
              SELECT 1 FROM dbo.SaltProduction sp2
              WHERE sp2.SaltpanId = s.SaltpanId AND sp2.Status IN ('SUBMITTED', 'PENDING')
            ) OR EXISTS (
              SELECT 1 FROM dbo.ProductionAlerts pa3
              WHERE pa3.SaltpanId = s.SaltpanId AND pa3.IsAcknowledged = 0 AND pa3.Severity IN ('WARNING', 'MEDIUM', 'HIGH')
            ) OR s.Status IN ('MAINTENANCE', 'BREAKDOWN') OR EXISTS (
              SELECT 1 FROM dbo.BreakdownRecords br2
              WHERE br2.SaltpanId = s.SaltpanId AND br2.Status IN ('OPEN', 'IN_PROGRESS')
            ) OR EXISTS (
              SELECT 1 FROM dbo.MaintenanceLogs ml2
              INNER JOIN dbo.Equipment eq2 ON eq2.EquipmentId = ml2.EquipmentId
              WHERE eq2.SaltpanId = s.SaltpanId AND ml2.Status IN ('PENDING', 'IN_PROGRESS')
            ) THEN 'YELLOW'
            ELSE 'GREEN'
          END AS PanHealthStatus,
          CASE
            WHEN pipeLatest.AiStatus = 'DIRTY'
              OR ISNULL(al.ActiveAlerts, 0) > 0
              OR le.IsPoisonCritical = 1
              OR le.ValidationStatus IN ('CRITICAL', 'OUT OF RANGE', 'WARNING', 'BELOW TARGET', 'ABOVE TARGET', 'REJECTED')
              OR s.Status IN ('MAINTENANCE', 'BREAKDOWN')
            THEN 'ALERT'
            WHEN le.ApprovalStatus = 'APPROVED'
              OR le.HarvestingStatus IN ('COMPLETED', 'HARVESTED')
            THEN 'COMPLETED'
            WHEN le.PanEntryId IS NOT NULL
              AND (le.IsDraft = 1 OR le.ApprovalStatus IN ('SUBMITTED', 'PENDING', 'PENDING MANAGER REVIEW', 'CORRECTION_REQUESTED') OR le.ApprovalStatus IS NULL)
            THEN 'PENDING'
            WHEN s.Status = 'INACTIVE'
            THEN 'PENDING'
            ELSE 'ACTIVE'
          END AS GridStatus
        FROM dbo.Saltpans s
        LEFT JOIN dbo.LocationPlots lp ON lp.PlotId = s.PlotId
        OUTER APPLY (
          SELECT TOP 1 e.*
          FROM dbo.PanDailyEntries e
          WHERE e.SaltpanId = s.SaltpanId AND e.EntryDate = @EntryDate
          ORDER BY e.CreatedAt DESC, e.PanEntryId DESC
        ) le
        OUTER APPLY (
          SELECT COUNT(*) AS ActiveAlerts
          FROM dbo.ProductionAlerts pa
          WHERE pa.SaltpanId = s.SaltpanId AND pa.IsAcknowledged = 0
        ) al
        OUTER APPLY (
          SELECT TOP 1 pi.AiStatus, pi.PhotoUrl, pi.DirtPercentage
          FROM dbo.PanPipeInspections pi
          WHERE pi.SaltpanId = s.SaltpanId
            AND ISNULL(LTRIM(RTRIM(pi.PhotoUrl)), '') <> ''
          ORDER BY pi.InspectionDate DESC, pi.InspectionId DESC
        ) pipeLatest
        WHERE s.IsActive = 1
          AND ISNULL(s.PanCategory, '') <> 'PLOT_MASTER'
          AND (${roleScopeClause})
      )
    `;

    const baseParams = [
      { name: 'EntryDate', type: sql.Date, value: entryDate },
      { name: 'StartDate', type: sql.Date, value: startDate },
      { name: 'EndDate', type: sql.Date, value: endDate },
    ];

    const [summaryRes, areasRes, sectionsRes] = await Promise.all([
      executeQuery(
        `${baseCte}
         SELECT
           COUNT(DISTINCT AreaId) AS TotalAreas,
           COUNT(DISTINCT SectionId) AS TotalSections,
           COUNT(*) AS TotalPans,
           SUM(CASE WHEN GridStatus = 'ACTIVE' THEN 1 ELSE 0 END) AS ActivePans,
           SUM(CASE WHEN GridStatus = 'PENDING' THEN 1 ELSE 0 END) AS PendingPans,
           SUM(CASE WHEN GridStatus = 'ALERT' THEN 1 ELSE 0 END) AS AlertPans,
           SUM(CASE WHEN GridStatus = 'COMPLETED' THEN 1 ELSE 0 END) AS CompletedPans,
           SUM(CASE WHEN PanCategory = 'PATTHY' THEN 1 ELSE 0 END) AS PatthyCount,
           SUM(CASE WHEN PanCategory = 'THEPPAM' THEN 1 ELSE 0 END) AS TheppamCount
         FROM PanGridBase`,
        baseParams
      ),
      executeQuery(
        `${baseCte}
         SELECT DISTINCT AreaId
         FROM PanGridBase
         WHERE AreaId IS NOT NULL AND LTRIM(RTRIM(AreaId)) <> ''
         ORDER BY AreaId`,
        baseParams
      ),
      executeQuery(
        `${baseCte}
         SELECT DISTINCT SectionId, AreaId, SectionName, PlotOrder
         FROM PanGridBase
         WHERE SectionId IS NOT NULL
         ORDER BY AreaId, PlotOrder, SectionName`,
        baseParams
      ),
    ]);

    const filterConds = ['1 = 1'];
    const filterParams = [
      { name: 'EntryDate', type: sql.Date, value: entryDate },
      { name: 'StartDate', type: sql.Date, value: startDate },
      { name: 'EndDate', type: sql.Date, value: endDate },
      { name: 'Offset', type: sql.Int, value: offset },
      { name: 'Limit', type: sql.Int, value: limit },
    ];

    if (area) {
      filterConds.push('AreaId = @Area');
      filterParams.push({ name: 'Area', type: sql.NVarChar(150), value: area });
    }
    if (sectionId) {
      filterConds.push('SectionId = @SectionId');
      filterParams.push({ name: 'SectionId', type: sql.Int, value: sectionId });
    }
    if (panCategory && panCategory !== 'ALL') {
      filterConds.push('PanCategory = @PanCategory');
      filterParams.push({ name: 'PanCategory', type: sql.NVarChar(30), value: panCategory });
    }
    if (statusFilter && statusFilter !== 'ALL') {
      filterConds.push('GridStatus = @GridStatus');
      filterParams.push({ name: 'GridStatus', type: sql.NVarChar(20), value: statusFilter });
    }
    if (search) {
      filterConds.push('(PanNumber LIKE @Search OR PanName LIKE @Search OR AreaId LIKE @Search OR SectionName LIKE @Search)');
      filterParams.push({ name: 'Search', type: sql.NVarChar(150), value: `%${search}%` });
    }

    const whereSql = filterConds.join(' AND ');
    const countRes = await executeQuery(
      `${baseCte} SELECT COUNT(*) AS Total FROM PanGridBase WHERE ${whereSql}`,
      filterParams
    );
    const total = Number(countRes.recordset[0]?.Total || 0);

    const rowsRes = await executeQuery(
      `${baseCte}
       SELECT *
       FROM PanGridBase
       WHERE ${whereSql}
       ORDER BY AreaId, ISNULL(PlotOrder, 9999), SectionName, CASE WHEN PanCategory = 'THEPPAM' THEN 1 WHEN PanCategory = 'PATTHY' THEN 2 ELSE 3 END, SaltpanId
       OFFSET @Offset ROWS FETCH NEXT @Limit ROWS ONLY`,
      filterParams
    );

    res.json({
      success: true,
      data: {
        summary: summaryRes.recordset[0] || {
          TotalAreas: 0,
          TotalSections: 0,
          TotalPans: 0,
          ActivePans: 0,
          PendingPans: 0,
          AlertPans: 0,
          CompletedPans: 0,
          PatthyCount: 0,
          TheppamCount: 0,
        },
        filters: {
          areas: areasRes.recordset.map((r) => r.AreaId),
          sections: sectionsRes.recordset,
        },
        rows: rowsRes.recordset,
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.max(1, Math.ceil(total / limit)),
        },
      },
    });
  } catch (err) {
    next(err);
  }
}

async function getSaltPanDetail(req, res, next) {
  try {
    const saltpanId = parseInt(req.params.saltpanId, 10);
    if (!Number.isInteger(saltpanId) || saltpanId <= 0) {
      throw new ApiError(400, 'Invalid Saltpan ID');
    }
    if (!hasSaltpanAccess(req.user, saltpanId)) {
      throw new ApiError(403, 'You do not have access to this saltpan');
    }

    const [panRes, entriesRes, supervisorsRes, alertsRes] = await Promise.all([
      executeQuery(
        `SELECT s.*, lp.PlotName AS SectionName, lp.LocationCode AS AreaCode, lp.SaltpanId AS PlotMasterSaltpanId
         FROM dbo.Saltpans s
         LEFT JOIN dbo.LocationPlots lp ON lp.PlotId = s.PlotId
         WHERE s.SaltpanId = @SaltpanId`,
        [{ name: 'SaltpanId', type: sql.Int, value: saltpanId }]
      ),
      executeQuery(
        `SELECT TOP 25 e.*, u.FullName AS SupervisorName, u.Username AS SupervisorUsername,
                ap.FullName AS ApprovedByName
         FROM dbo.PanDailyEntries e
         LEFT JOIN dbo.Users u ON u.UserId = e.SupervisorId
         LEFT JOIN dbo.Users ap ON ap.UserId = e.ApprovedBy
         WHERE e.SaltpanId = @SaltpanId
         ORDER BY e.EntryDate DESC, e.CreatedAt DESC`,
        [{ name: 'SaltpanId', type: sql.Int, value: saltpanId }]
      ),
      executeQuery(
        `SELECT DISTINCT u.UserId, u.FullName, u.Username, r.RoleName
         FROM dbo.UserSaltpanAssignments usa
         INNER JOIN dbo.Users u ON u.UserId = usa.UserId AND u.IsActive = 1
         INNER JOIN dbo.Roles r ON r.RoleId = u.RoleId
         LEFT JOIN dbo.LocationPlots lp ON lp.SaltpanId = usa.SaltpanId AND lp.IsActive = 1
         LEFT JOIN dbo.Saltpans sc ON sc.PlotId = lp.PlotId
         WHERE usa.IsActive = 1
           AND (usa.SaltpanId = @SaltpanId OR sc.SaltpanId = @SaltpanId)
         ORDER BY r.RoleName, u.FullName`,
        [{ name: 'SaltpanId', type: sql.Int, value: saltpanId }]
      ),
      executeQuery(
        `SELECT TOP 15 pa.*, u.FullName AS AcknowledgedByName
         FROM dbo.ProductionAlerts pa
         LEFT JOIN dbo.Users u ON u.UserId = pa.AcknowledgedBy
         WHERE pa.SaltpanId = @SaltpanId
         ORDER BY pa.CreatedAt DESC`,
        [{ name: 'SaltpanId', type: sql.Int, value: saltpanId }]
      ),
    ]);

    const pan = panRes.recordset[0];
    if (!pan) throw new ApiError(404, 'Salt pan not found');

    const entryIds = entriesRes.recordset.map((e) => String(e.PanEntryId));
    const entryIdList = entryIds.length ? entryIds.map((x) => `'${x}'`).join(',') : "'-1'";

    const [auditRes, correctionsRes, validationsRes, approvalsRes, maintRes, pipeRes] = await Promise.all([
      executeQuery(
        `SELECT TOP 30 AuditId, Username, Action, Module, RecordId, PreviousValue, NewValue, ChangeReason, CreatedAt
         FROM dbo.AuditLogs
         WHERE (Module = 'Saltpans' AND RecordId = @PanIdStr)
            OR (Module = 'PanDailyEntries' AND RecordId IN (${entryIdList}))
         ORDER BY CreatedAt DESC`,
        [{ name: 'PanIdStr', type: sql.NVarChar(50), value: String(saltpanId) }]
      ),
      entryIds.length > 0
        ? executeQuery(
          `SELECT TOP 25 ch.*, u.FullName AS CorrectedByName
           FROM dbo.ProductionCorrectionHistory ch
           LEFT JOIN dbo.Users u ON u.UserId = ch.CorrectedBy
           WHERE ch.PanEntryId IN (${entryIds.join(',')})
           ORDER BY ch.CorrectedAt DESC`
        )
        : Promise.resolve({ recordset: [] }),
      entryIds.length > 0
        ? executeQuery(
          `SELECT TOP 40 pvr.ValidationId, pvr.PanEntryId, pvr.RuleName, pvr.ExpectedValue, pvr.ActualValue,
                  pvr.Status, pvr.Severity, pvr.Message, pvr.CreatedAt,
                  e.EntryDate, u.FullName AS SupervisorName
           FROM dbo.ProductionValidationResults pvr
           INNER JOIN dbo.PanDailyEntries e ON e.PanEntryId = pvr.PanEntryId
           LEFT JOIN dbo.Users u ON u.UserId = e.SupervisorId
           WHERE pvr.PanEntryId IN (${entryIds.join(',')})
           ORDER BY pvr.CreatedAt DESC`
        )
        : Promise.resolve({ recordset: [] }),
      executeQuery(
        `SELECT TOP 15 ApprovalId, ModuleName, CurrentStatus, SubmittedAt, CorrectionReason, RejectionReason
         FROM dbo.Approvals
         WHERE SaltpanId = @SaltpanId AND CurrentStatus IN ('SUBMITTED', 'UNDER_REVIEW', 'CORRECTION_REQUESTED')
         ORDER BY SubmittedAt DESC`,
        [{ name: 'SaltpanId', type: sql.Int, value: saltpanId }]
      ),
      executeQuery(
        `SELECT TOP 10 'Breakdown' AS IssueType, br.ProblemDescription AS Details, br.Severity, br.Status, br.BreakdownDate AS EventDate
         FROM dbo.BreakdownRecords br
         WHERE br.SaltpanId = @SaltpanId AND br.Status IN ('OPEN', 'IN_PROGRESS')
         UNION ALL
         SELECT TOP 10 'Maintenance' AS IssueType, ml.IssueDescription AS Details, 'WARNING' AS Severity, ml.Status, ml.RequestDate AS EventDate
         FROM dbo.MaintenanceLogs ml
         INNER JOIN dbo.Equipment eq ON eq.EquipmentId = ml.EquipmentId
         WHERE eq.SaltpanId = @SaltpanId AND ml.Status IN ('PENDING', 'IN_PROGRESS')`,
        [{ name: 'SaltpanId', type: sql.Int, value: saltpanId }]
      ),
      executeQuery(
        `IF OBJECT_ID('dbo.PanPipeInspections', 'U') IS NOT NULL
         BEGIN
           SELECT TOP 24 p.*, u.FullName AS UploadedByName
           FROM dbo.PanPipeInspections p
           LEFT JOIN dbo.Users u ON u.UserId = p.UploadedBy
           WHERE p.SaltpanId = @SaltpanId
           ORDER BY p.InspectionDate DESC, p.InspectionId DESC
         END
         ELSE SELECT TOP 0 CAST(NULL AS INT) AS InspectionId`,
        [{ name: 'SaltpanId', type: sql.Int, value: saltpanId }]
      ),
    ]);

    const [dailyEntries, pipeInspections] = await Promise.all([
      enrichEntriesWithS3Photos(entriesRes.recordset || []),
      enrichPipeInspectionsWithS3Photos(pipeRes.recordset || []),
    ]);

    res.json({
      success: true,
      data: {
        pan,
        dailyEntries,
        supervisors: supervisorsRes.recordset,
        alerts: alertsRes.recordset,
        validationResults: validationsRes.recordset,
        pendingApprovals: approvalsRes.recordset,
        machineryIssues: maintRes.recordset,
        pipeInspections,
        auditHistory: auditRes.recordset,
        corrections: correctionsRes.recordset,
      },
    });
  } catch (err) {
    next(err);
  }
}

async function updatePanName(req, res, next) {
  try {
    const saltpanId = parseInt(req.params.saltpanId, 10);
    const panName = String(req.body?.panName || '').trim();
    if (!panName) throw new ApiError(400, 'Pan name is required');
    const r = await executeQuery(
      `UPDATE dbo.Saltpans SET PanName = @PanName, UpdatedAt = SYSUTCDATETIME() OUTPUT INSERTED.SaltpanId, INSERTED.PanName WHERE SaltpanId = @SaltpanId`,
      [
        { name: 'SaltpanId', type: sql.Int, value: saltpanId },
        { name: 'PanName', type: sql.NVarChar(120), value: panName },
      ]
    );
    if (!r.recordset[0]) throw new ApiError(404, 'Saltpan not found');
    res.json({ success: true, data: r.recordset[0], message: 'Pan name updated' });
  } catch (err) {
    next(err);
  }
}

async function updatePanCategory(req, res, next) {
  try {
    const saltpanId = parseInt(req.params.saltpanId, 10);
    if (!Number.isInteger(saltpanId) || saltpanId <= 0) {
      throw new ApiError(400, 'Invalid saltpanId');
    }
    const newCategory = String(req.body?.panCategory || '').trim().toUpperCase();
    if (!['PATTHY', 'THEPPAM'].includes(newCategory)) {
      throw new ApiError(400, 'panCategory must be PATTHY or THEPPAM');
    }

    const result = await withTransaction(async (tx, s) => {
      const existingRes = await new s.Request(tx)
        .input('SaltpanId', s.Int, saltpanId)
        .query(`SELECT SaltpanId, PanNumber, PanName, PanCategory, PanType, PlotId FROM dbo.Saltpans WHERE SaltpanId = @SaltpanId`);
      const existing = existingRes.recordset[0];
      if (!existing) throw new ApiError(404, 'Saltpan not found');

      const newPanType = newCategory === 'THEPPAM' ? 'EVAPORATION' : 'CRYSTALLIZER';
      let updatedName = existing.PanName || existing.PanNumber;
      if (newCategory === 'THEPPAM') {
        updatedName = updatedName.replace(/\bPatthy\b/gi, 'Theppam');
      } else {
        updatedName = updatedName.replace(/\bTheppam\b/gi, 'Patthy');
      }

      const updRes = await new s.Request(tx)
        .input('SaltpanId', s.Int, saltpanId)
        .input('PanCategory', s.NVarChar(30), newCategory)
        .input('PanType', s.NVarChar(30), newPanType)
        .input('PanName', s.NVarChar(120), updatedName)
        .query(`
          UPDATE dbo.Saltpans
          SET PanCategory = @PanCategory,
              PanType = @PanType,
              PanName = @PanName,
              UpdatedAt = SYSUTCDATETIME()
          OUTPUT INSERTED.SaltpanId, INSERTED.PanNumber, INSERTED.PanName, INSERTED.PanCategory, INSERTED.PanType, INSERTED.PlotId
          WHERE SaltpanId = @SaltpanId
        `);

      await new s.Request(tx)
        .input('SaltpanId', s.Int, saltpanId)
        .input('PanCategory', s.NVarChar(30), newCategory)
        .query(`
          UPDATE dbo.PanTargets
          SET PanCategory = @PanCategory
          WHERE SaltpanId = @SaltpanId
        `);

      let counts = null;
      if (existing.PlotId) {
        const cntRes = await new s.Request(tx)
          .input('PlotId', s.Int, existing.PlotId)
          .query(`
            UPDATE dbo.LocationPlots
            SET PatthyCount = (SELECT COUNT(*) FROM dbo.Saltpans WHERE PlotId = @PlotId AND IsActive = 1 AND PanCategory = 'PATTHY'),
                TheppamCount = (SELECT COUNT(*) FROM dbo.Saltpans WHERE PlotId = @PlotId AND IsActive = 1 AND PanCategory = 'THEPPAM'),
                HasTheppamData = CASE WHEN (SELECT COUNT(*) FROM dbo.Saltpans WHERE PlotId = @PlotId AND IsActive = 1 AND PanCategory = 'THEPPAM') > 0 THEN 1 ELSE 0 END,
                UpdatedAt = SYSUTCDATETIME()
            OUTPUT INSERTED.PatthyCount, INSERTED.TheppamCount
            WHERE PlotId = @PlotId
          `);
        counts = cntRes.recordset[0] || null;
      }

      return { pan: updRes.recordset[0], counts };
    });

    res.json({
      success: true,
      data: result.pan,
      counts: result.counts,
      message: `Pan converted to ${newCategory === 'THEPPAM' ? 'Theppam' : 'Patthy'}`,
    });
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
  getPlotPans,
  generatePlotPans,
  listPanData,
  getPanRecords,
  createPanData,
  deletePanData,
  deleteAllPanData,
  updatePanDimensions,
  updatePanName,
  updatePanCategory,
  updatePanGps,
  getSaltPanGrid,
  getSaltPanDetail,
};
