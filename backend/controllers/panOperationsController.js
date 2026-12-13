const { getPool, sql } = require('../config/db');
const { applyStockMovement } = require('../services/stockService');
const { createNotification } = require('../utils/notificationHelper');

function haversineMeters(lat1, lon1, lat2, lon2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

/**
 * Automatic Target Validation Engine
 * Evaluates a daily pan entry against its effective manager-approved target.
 */
async function validatePanEntry(transaction, entry, target, stages, dimensions, panMaster) {
  const results = [];
  let overallStatus = 'NORMAL';
  let isPoisonCritical = false;
  let detectedStageNumber = null;

  const addResult = (ruleName, expectedValue, actualValue, status, severity, message) => {
    results.push({ ruleName, expectedValue, actualValue, status, severity, message });
    if (severity === 'CRITICAL') overallStatus = 'CRITICAL';
    else if (severity === 'HIGH' && overallStatus !== 'CRITICAL') overallStatus = 'OUT OF RANGE';
    else if (severity === 'WARNING' && !['CRITICAL', 'OUT OF RANGE'].includes(overallStatus)) overallStatus = 'WARNING';
  };

  // 0. Compare Supervisor Entry (Width, Height, Vertical Lines, Horizontal Lines) vs Manager-filled Master
  if (panMaster) {
    if (panMaster.PanWidthM != null && entry.panWidthM != null && Number(entry.panWidthM) !== Number(panMaster.PanWidthM)) {
      addResult('Pan Width', `${panMaster.PanWidthM} m`, `${entry.panWidthM} m`, 'OUT OF RANGE', 'HIGH',
        `Width mismatch on ${panMaster.PanNumber}: Manager set ${panMaster.PanWidthM}m, Supervisor entered ${entry.panWidthM}m.`);
    }
    if (panMaster.PanHeightM != null && entry.panHeightM != null && Number(entry.panHeightM) !== Number(panMaster.PanHeightM)) {
      addResult('Pan Height', `${panMaster.PanHeightM} m`, `${entry.panHeightM} m`, 'OUT OF RANGE', 'HIGH',
        `Height mismatch on ${panMaster.PanNumber}: Manager set ${panMaster.PanHeightM}m, Supervisor entered ${entry.panHeightM}m.`);
    }
    const isTheppam = panMaster.PanCategory === 'THEPPAM' || entry.panCategory === 'THEPPAM';
    if (!isTheppam) {
      const supVert = entry.completedVerticalLines ?? entry.totalVerticalLines;
      if (panMaster.VerticalLines != null && supVert != null && Number(supVert) !== Number(panMaster.VerticalLines)) {
        addResult('Vertical Line Count', `${panMaster.VerticalLines}`, `${supVert}`, 'OUT OF RANGE', 'HIGH',
          `Vertical lines mismatch on ${panMaster.PanNumber}: Manager set ${panMaster.VerticalLines}, Supervisor entered ${supVert}.`);
      }
      const supHoriz = entry.completedHorizontalLines ?? entry.totalHorizontalLines;
      if (panMaster.HorizontalLines != null && supHoriz != null && Number(supHoriz) !== Number(panMaster.HorizontalLines)) {
        addResult('Horizontal Line Count', `${panMaster.HorizontalLines}`, `${supHoriz}`, 'OUT OF RANGE', 'HIGH',
          `Horizontal lines mismatch on ${panMaster.PanNumber}: Manager set ${panMaster.HorizontalLines}, Supervisor entered ${supHoriz}.`);
      }
    }

    // 0b. GPS Coordinate Validation (only flag if Supervisor explicitly sent wrong GPS >200m away)
    if (panMaster.Latitude != null && panMaster.Longitude != null && entry.supervisorLat != null && entry.supervisorLng != null) {
      const dist = haversineMeters(Number(panMaster.Latitude), Number(panMaster.Longitude), Number(entry.supervisorLat), Number(entry.supervisorLng));
      if (dist > 200) {
        addResult('Supervisor GPS Location', `${panMaster.Latitude}, ${panMaster.Longitude}`, `${entry.supervisorLat}, ${entry.supervisorLng} (${Math.round(dist)}m away)`, 'OUT OF RANGE', 'HIGH',
          `Wrong GPS location on ${panMaster.PanNumber}: Supervisor submitted ${Math.round(dist)}m away from registered pan coordinates.`);
      }
    }
  }

  const degree = entry.currentDegree ?? entry.brineDensity ?? entry.headDegree ?? null;

  // 1. Pump Degree Validation (7-24° Bé & 17 stages)
  if (entry.panCategory === 'PUMP' && degree != null) {
    const minD = target?.PumpStartDegree ?? 7;
    const maxD = target?.PumpEndDegree ?? 24;
    if (degree < minD || degree > maxD) {
      addResult('Pump Degree Range', `${minD}° - ${maxD}° Bé`, `${degree}° Bé`, 'OUT OF RANGE', 'HIGH',
        `Pump degree ${degree}° Bé is outside configured range (${minD}° - ${maxD}° Bé).`);
    } else {
      // Detect sequential stage [min, max) except last stage [23, 24]
      const matched = (stages || []).find((s, idx) =>
        idx === stages.length - 1 ? (degree >= s.MinDegree && degree <= s.MaxDegree) : (degree >= s.MinDegree && degree < s.MaxDegree)
      );
      if (matched) detectedStageNumber = matched.StageNumber;
      addResult('Pump Degree Range', `${minD}° - ${maxD}° Bé`, `${degree}° Bé (Stage ${detectedStageNumber || '-'})`, 'WITHIN RANGE', 'NORMAL',
        `Pump degree ${degree}° Bé is within operating range.`);
    }
  }

  // 2. Patthy Degree Validation (24-26° Bé, >26° Bé = POISON / CRITICAL)
  if (entry.panCategory === 'PATTHY' && degree != null) {
    const minD = target?.PatthyMinDegree ?? 24;
    const maxD = target?.PatthyMaxDegree ?? 26;
    const poisonD = target?.PatthyPoisonThreshold ?? 26;

    if (degree > poisonD) {
      isPoisonCritical = true;
      addResult('Patthy Degree Range', `${minD}° - ${maxD}° Bé`, `${degree}° Bé`, 'CRITICAL', 'CRITICAL',
        `POISON / CRITICAL: Patthy degree ${degree}° Bé exceeds ${poisonD}° Bé threshold! Immediate action required.`);
    } else if (degree < minD) {
      addResult('Patthy Degree Range', `${minD}° - ${maxD}° Bé`, `${degree}° Bé`, 'WITHIN RANGE', 'NORMAL',
        `Patthy degree ${degree}° Bé recorded (forming toward ${minD}° - ${maxD}° Bé).`);
    } else {
      addResult('Patthy Degree Range', `${minD}° - ${maxD}° Bé`, `${degree}° Bé`, 'WITHIN RANGE', 'NORMAL',
        `Patthy degree ${degree}° Bé is within configured range.`);
    }
  }

  // 3. Temperature Validation
  if (entry.temperatureC != null && target && (target.TempMin != null || target.TempMax != null)) {
    const tMin = target.TempMin ?? -999;
    const tMax = target.TempMax ?? 999;
    if (entry.temperatureC < tMin || entry.temperatureC > tMax) {
      addResult('Temperature', `${target.TempMin ?? '-'} - ${target.TempMax ?? '-'} °C`, `${entry.temperatureC} °C`,
        'OUT OF RANGE', 'WARNING', `Temperature ${entry.temperatureC} °C is outside target range.`);
    }
  }

  // 4. Water Level Validation (checks PanTargets first, falls back to Saltpans target)
  const wlMinTarget = target?.WaterLevelMinCm ?? panMaster?.WaterLevelMinCm ?? null;
  const wlMaxTarget = target?.WaterLevelMaxCm ?? panMaster?.WaterLevelMaxCm ?? null;
  if (entry.waterLevelCm != null && (wlMinTarget != null || wlMaxTarget != null)) {
    const wMin = wlMinTarget ?? 0;
    const wMax = wlMaxTarget ?? 99999;
    if (entry.waterLevelCm < wMin || entry.waterLevelCm > wMax) {
      addResult('Water Level', `${wlMinTarget ?? '-'} - ${wlMaxTarget ?? '-'} cm`, `${entry.waterLevelCm} cm`,
        'OUT OF RANGE', 'HIGH', `Water level ${entry.waterLevelCm} cm is outside target range (${wlMinTarget ?? '-'} - ${wlMaxTarget ?? '-'} cm).`);
    }
  }

  // 5. Vertical & Horizontal Harvesting Progress
  if (dimensions && (entry.completedVerticalLines != null || entry.completedHorizontalLines != null)) {
    const targetLines = (dimensions.VerticalLineCount || 0) + (dimensions.HorizontalLineCount || 0);
    const doneLines = (entry.completedVerticalLines || 0) + (entry.completedHorizontalLines || 0);
    if (targetLines > 0 && doneLines < (dimensions.ExpectedCompletedLines || 0)) {
      addResult('Harvesting Lines', `${dimensions.ExpectedCompletedLines} lines`, `${doneLines} lines`,
        'BELOW TARGET', 'WARNING', `Completed harvesting lines (${doneLines}) below target (${dimensions.ExpectedCompletedLines}).`);
    }
  }

  return { overallStatus, isPoisonCritical, detectedStageNumber, results };
}

exports.submitPanEntry = async (req, res, next) => {
  const pool = await getPool();
  const transaction = new sql.Transaction(pool);
  try {
    const entries = Array.isArray(req.body.entries) ? req.body.entries : [req.body];
    if (entries.length === 0) {
      return res.status(400).json({ success: false, message: 'No entries provided' });
    }

    await transaction.begin();
    const saved = [];

    for (const e of entries) {
      const saltpanId = Number(e.saltpanId);
      const entryDate = e.entryDate || new Date().toISOString().slice(0, 10);

      // Allow Supervisors to update/edit today's entry by passing entryId or replacing same-day entry
      const existingEntryId = e.panEntryId ? Number(e.panEntryId) : null;

      // Fetch Pan Master (Manager Width, Height, VerticalLines, HorizontalLines) & effective target sequentially on transaction
      const panMasterRes = await new sql.Request(transaction)
        .input('saltpanId', sql.Int, saltpanId)
        .query(`SELECT SaltpanId, PanNumber, PanName, PanCategory, Location, PanWidthM, PanHeightM, VerticalLines, HorizontalLines, WaterLevelMinCm, WaterLevelMaxCm, Latitude, Longitude, GpsAccuracyM FROM dbo.Saltpans WHERE SaltpanId = @saltpanId`);
      const targetRes = await new sql.Request(transaction)
        .input('saltpanId', sql.Int, saltpanId)
        .input('entryDate', sql.Date, entryDate)
        .query(`
          SELECT TOP 1 * FROM dbo.PanTargets
          WHERE SaltpanId = @saltpanId AND IsActive = 1 AND EffectiveDate <= @entryDate
          ORDER BY EffectiveDate DESC, TargetId DESC
        `);
      const panMaster = panMasterRes.recordset[0] || null;
      const target = targetRes.recordset[0] || null;

      let stages = [];
      let dimensions = null;
      if (target) {
        const stRes = await new sql.Request(transaction).input('tid', sql.Int, target.TargetId)
          .query('SELECT * FROM dbo.PanTargetDegreeStages WHERE TargetId = @tid ORDER BY StageNumber');
        const dimRes = await new sql.Request(transaction).input('tid', sql.Int, target.TargetId)
          .query('SELECT * FROM dbo.PanDimensions WHERE TargetId = @tid');
        stages = stRes.recordset;
        dimensions = dimRes.recordset[0] || null;
      }

      const validation = e.isDraft
        ? { overallStatus: 'PENDING MANAGER REVIEW', isPoisonCritical: false, detectedStageNumber: null, results: [] }
        : await validatePanEntry(transaction, e, target, stages, dimensions, panMaster);

      // Auto-calculate work completion %
      let workPct = e.workCompletionPct ?? null;
      if (workPct == null && (e.totalVerticalLines || e.totalHorizontalLines)) {
        const total = (e.totalVerticalLines || 0) + (e.totalHorizontalLines || 0);
        const done = (e.completedVerticalLines || 0) + (e.completedHorizontalLines || 0);
        if (total > 0) workPct = Number(((done / total) * 100).toFixed(2));
      }

      const waterSupplyDone = Boolean(e.waterSupplyDone);
      const waterSuppliedDate = waterSupplyDone && e.waterSuppliedDate ? e.waterSuppliedDate : null;
      let expectedHarvestDate = null;
      if ((e.panCategory || target?.PanCategory || 'PATTHY') === 'PATTHY' && waterSupplyDone && waterSuppliedDate) {
        const d = new Date(waterSuppliedDate);
        d.setUTCDate(d.getUTCDate() + 15);
        expectedHarvestDate = d.toISOString().slice(0, 10);
      }

      if (existingEntryId) {
        await new sql.Request(transaction)
          .input('PanEntryId', sql.Int, existingEntryId)
          .input('PanWidthM', sql.Decimal(10, 2), e.panWidthM ?? null)
          .input('PanHeightM', sql.Decimal(10, 2), e.panHeightM ?? null)
          .input('CompletedVerticalLines', sql.Int, e.completedVerticalLines ?? null)
          .input('CompletedHorizontalLines', sql.Int, e.completedHorizontalLines ?? null)
          .input('WaterLevelCm', sql.Decimal(10, 2), e.waterLevelCm ?? null)
          .input('CurrentDegree', sql.Decimal(5, 2), e.currentDegree ?? null)
          .input('BrineDensity', sql.Decimal(5, 2), e.brineDensity ?? null)
          .input('TemperatureC', sql.Decimal(5, 2), e.temperatureC ?? null)
          .input('HarvestedSaltMT', sql.Decimal(12, 3), e.harvestedSaltMT ?? null)
          .input('DensityPhotoUrl', sql.NVarChar(500), e.densityPhotoUrl || null)
          .input('TemperaturePhotoUrl', sql.NVarChar(500), e.temperaturePhotoUrl || null)
          .input('DensityPhotoLat', sql.Decimal(10, 7), e.densityPhotoLat ?? null)
          .input('DensityPhotoLng', sql.Decimal(10, 7), e.densityPhotoLng ?? null)
          .input('TemperaturePhotoLat', sql.Decimal(10, 7), e.temperaturePhotoLat ?? null)
          .input('TemperaturePhotoLng', sql.Decimal(10, 7), e.temperaturePhotoLng ?? null)
          .input('WaterSupplyDone', sql.Bit, waterSupplyDone ? 1 : 0)
          .input('WaterSuppliedDate', sql.Date, waterSuppliedDate)
          .input('ExpectedHarvestDate', sql.Date, expectedHarvestDate)
          .input('Remarks', sql.NVarChar(1000), e.remarks || null)
          .input('ValidationStatus', sql.NVarChar(30), validation.overallStatus)
          .query(`
            UPDATE dbo.PanDailyEntries
            SET PanWidthM = @PanWidthM, PanHeightM = @PanHeightM,
                CompletedVerticalLines = @CompletedVerticalLines, CompletedHorizontalLines = @CompletedHorizontalLines,
                WaterLevelCm = @WaterLevelCm, CurrentDegree = @CurrentDegree, BrineDensity = @BrineDensity,
                TemperatureC = @TemperatureC, HarvestedSaltMT = @HarvestedSaltMT,
                DensityPhotoUrl = COALESCE(@DensityPhotoUrl, DensityPhotoUrl),
                TemperaturePhotoUrl = COALESCE(@TemperaturePhotoUrl, TemperaturePhotoUrl),
                DensityPhotoLat = COALESCE(@DensityPhotoLat, DensityPhotoLat),
                DensityPhotoLng = COALESCE(@DensityPhotoLng, DensityPhotoLng),
                TemperaturePhotoLat = COALESCE(@TemperaturePhotoLat, TemperaturePhotoLat),
                TemperaturePhotoLng = COALESCE(@TemperaturePhotoLng, TemperaturePhotoLng),
                WaterSupplyDone = @WaterSupplyDone, WaterSuppliedDate = @WaterSuppliedDate,
                ExpectedHarvestDate = @ExpectedHarvestDate, Remarks = @Remarks,
                ValidationStatus = @ValidationStatus, UpdatedAt = SYSUTCDATETIME()
            WHERE PanEntryId = @PanEntryId;
          `);
      }

      const insertRes = existingEntryId
        ? { recordset: [{ PanEntryId: existingEntryId }] }
        : await new sql.Request(transaction)
        .input('SaltpanId', sql.Int, saltpanId)
        .input('TargetId', sql.Int, target?.TargetId || null)
        .input('EntryDate', sql.Date, entryDate)
        .input('PanCategory', sql.NVarChar(30), e.panCategory || target?.PanCategory || 'PATTHY')
        .input('SupervisorId', sql.Int, req.user.userId)
        .input('IsDraft', sql.Bit, e.isDraft ? 1 : 0)
        .input('StartingDegree', sql.Decimal(5, 2), e.startingDegree ?? null)
        .input('EndingDegree', sql.Decimal(5, 2), e.endingDegree ?? null)
        .input('CurrentDegree', sql.Decimal(5, 2), e.currentDegree ?? null)
        .input('HeadDegree', sql.Decimal(5, 2), e.headDegree ?? null)
        .input('TailDegree', sql.Decimal(5, 2), e.tailDegree ?? null)
        .input('DetectedStageNumber', sql.Int, validation.detectedStageNumber)
        .input('BrineDensity', sql.Decimal(5, 2), e.brineDensity ?? null)
        .input('WaterLevelCm', sql.Decimal(10, 2), e.waterLevelCm ?? null)
        .input('WaterDepth', sql.Decimal(10, 3), e.waterDepth ?? null)
        .input('TemperatureC', sql.Decimal(5, 2), e.temperatureC ?? null)
        .input('PumpRunningStatus', sql.NVarChar(30), e.pumpRunningStatus || null)
        .input('WaterInflowKL', sql.Decimal(12, 2), e.waterInflowKL ?? null)
        .input('WaterOutflowKL', sql.Decimal(12, 2), e.waterOutflowKL ?? null)
        .input('SaltCrystalFormation', sql.NVarChar(100), e.saltCrystalFormation || null)
        .input('GrainSize', sql.NVarChar(50), e.grainSize || null)
        .input('SaltBedHeight', sql.Decimal(10, 3), e.saltBedHeight ?? null)
        .input('SaltQuality', sql.NVarChar(100), e.saltQuality || null)
        .input('HarvestingStatus', sql.NVarChar(50), e.harvestingStatus || null)
        .input('RakingStatus', sql.NVarChar(50), e.rakingStatus || null)
        .input('TotalVerticalLines', sql.Int, e.totalVerticalLines ?? dimensions?.VerticalLineCount ?? null)
        .input('CompletedVerticalLines', sql.Int, e.completedVerticalLines ?? null)
        .input('TotalHorizontalLines', sql.Int, e.totalHorizontalLines ?? dimensions?.HorizontalLineCount ?? null)
        .input('CompletedHorizontalLines', sql.Int, e.completedHorizontalLines ?? null)
        .input('VerticalHarvestHeight', sql.Decimal(10, 3), e.verticalHarvestHeight ?? null)
        .input('HorizontalHarvestHeight', sql.Decimal(10, 3), e.horizontalHarvestHeight ?? null)
        .input('CompletedPasses', sql.Int, e.completedPasses ?? null)
        .input('WorkCompletionPct', sql.Decimal(5, 2), workPct)
        .input('TotalWorkers', sql.Int, e.totalWorkers ?? null)
        .input('ProductionQtyMT', sql.Decimal(12, 3), e.productionQtyMT ?? null)
        .input('HarvestedSaltMT', sql.Decimal(12, 3), e.harvestedSaltMT ?? null)
        .input('WastageMT', sql.Decimal(12, 3), e.wastageMT ?? null)
        .input('RejectedSaltMT', sql.Decimal(12, 3), e.rejectedSaltMT ?? null)
        .input('MachineDowntimeMins', sql.Int, e.machineDowntimeMins ?? null)
        .input('BreakdownDetails', sql.NVarChar(500), e.breakdownDetails || null)
        .input('Remarks', sql.NVarChar(1000), e.remarks || null)
        .input('PhotoUrls', sql.NVarChar(sql.MAX), e.photoUrls ? JSON.stringify(e.photoUrls) : null)
        .input('PanWidthM', sql.Decimal(10, 2), e.panWidthM ?? null)
        .input('PanHeightM', sql.Decimal(10, 2), e.panHeightM ?? null)
        .input('DensityPhotoUrl', sql.NVarChar(500), e.densityPhotoUrl || null)
        .input('TemperaturePhotoUrl', sql.NVarChar(500), e.temperaturePhotoUrl || null)
        .input('DensityPhotoLat', sql.Decimal(10, 7), e.densityPhotoLat ?? null)
        .input('DensityPhotoLng', sql.Decimal(10, 7), e.densityPhotoLng ?? null)
        .input('TemperaturePhotoLat', sql.Decimal(10, 7), e.temperaturePhotoLat ?? null)
        .input('TemperaturePhotoLng', sql.Decimal(10, 7), e.temperaturePhotoLng ?? null)
        .input('WaterSupplyDone', sql.Bit, waterSupplyDone ? 1 : 0)
        .input('WaterSuppliedDate', sql.Date, waterSuppliedDate)
        .input('ExpectedHarvestDate', sql.Date, expectedHarvestDate)
        .input('ValidationStatus', sql.NVarChar(30), validation.overallStatus)
        .input('IsPoisonCritical', sql.Bit, validation.isPoisonCritical ? 1 : 0)
        .query(`
          INSERT INTO dbo.PanDailyEntries (
            SaltpanId, TargetId, EntryDate, PanCategory, SupervisorId, IsDraft,
            StartingDegree, EndingDegree, CurrentDegree, HeadDegree, TailDegree, DetectedStageNumber,
            BrineDensity, WaterLevelCm, WaterDepth, TemperatureC, PumpRunningStatus, WaterInflowKL, WaterOutflowKL,
            SaltCrystalFormation, GrainSize, SaltBedHeight, SaltQuality, HarvestingStatus, RakingStatus,
            TotalVerticalLines, CompletedVerticalLines, TotalHorizontalLines, CompletedHorizontalLines,
            VerticalHarvestHeight, HorizontalHarvestHeight, CompletedPasses, WorkCompletionPct,
            TotalWorkers, ProductionQtyMT, HarvestedSaltMT, WastageMT, RejectedSaltMT,
            MachineDowntimeMins, BreakdownDetails, Remarks, PhotoUrls, PanWidthM, PanHeightM, DensityPhotoUrl, TemperaturePhotoUrl, DensityPhotoLat, DensityPhotoLng, TemperaturePhotoLat, TemperaturePhotoLng, WaterSupplyDone, WaterSuppliedDate, ExpectedHarvestDate, ValidationStatus, IsPoisonCritical
          )
          OUTPUT INSERTED.PanEntryId
          VALUES (
            @SaltpanId, @TargetId, @EntryDate, @PanCategory, @SupervisorId, @IsDraft,
            @StartingDegree, @EndingDegree, @CurrentDegree, @HeadDegree, @TailDegree, @DetectedStageNumber,
            @BrineDensity, @WaterLevelCm, @WaterDepth, @TemperatureC, @PumpRunningStatus, @WaterInflowKL, @WaterOutflowKL,
            @SaltCrystalFormation, @GrainSize, @SaltBedHeight, @SaltQuality, @HarvestingStatus, @RakingStatus,
            @TotalVerticalLines, @CompletedVerticalLines, @TotalHorizontalLines, @CompletedHorizontalLines,
            @VerticalHarvestHeight, @HorizontalHarvestHeight, @CompletedPasses, @WorkCompletionPct,
            @TotalWorkers, @ProductionQtyMT, @HarvestedSaltMT, @WastageMT, @RejectedSaltMT,
            @MachineDowntimeMins, @BreakdownDetails, @Remarks, @PhotoUrls, @PanWidthM, @PanHeightM, @DensityPhotoUrl, @TemperaturePhotoUrl, @DensityPhotoLat, @DensityPhotoLng, @TemperaturePhotoLat, @TemperaturePhotoLng, @WaterSupplyDone, @WaterSuppliedDate, @ExpectedHarvestDate, @ValidationStatus, @IsPoisonCritical
          );
        `);

      const panEntryId = insertRes.recordset[0].PanEntryId;

      // Sync latest Water Supply & 15-day Harvest Reminder Date onto dbo.Saltpans
      if (!e.isDraft) {
        await new sql.Request(transaction)
          .input('SaltpanId', sql.Int, saltpanId)
          .input('WaterSupplyDone', sql.Bit, waterSupplyDone ? 1 : 0)
          .input('WaterSuppliedDate', sql.Date, waterSuppliedDate)
          .input('ExpectedHarvestDate', sql.Date, expectedHarvestDate)
          .query(`
            UPDATE dbo.Saltpans
            SET WaterSupplyDone = @WaterSupplyDone,
                WaterSuppliedDate = @WaterSuppliedDate,
                ExpectedHarvestDate = COALESCE(@ExpectedHarvestDate, ExpectedHarvestDate),
                UpdatedAt = SYSUTCDATETIME()
            WHERE SaltpanId = @SaltpanId;
          `);

        // Remind Supervisor ONLY on the exact 15th day (ExpectedHarvestDate === today)
        if (expectedHarvestDate) {
          const todayStr = new Date().toISOString().slice(0, 10);
          if (expectedHarvestDate === todayStr) {
            const msg = `PATTHY SALT HARVEST REMINDER: ${panMaster?.Location || ''} / ${panMaster?.PanNumber || saltpanId} reached 15 days from water supply (${waterSuppliedDate}). Harvest Date is TODAY (${expectedHarvestDate}).`;
            await new sql.Request(transaction)
              .input('Title', sql.NVarChar(200), 'Patthy Salt Harvest Reminder (15 Days)')
              .input('Message', sql.NVarChar(1000), msg)
              .input('SaltpanId', sql.Int, saltpanId)
              .query(`
                INSERT INTO dbo.Notifications (RoleTarget, Title, Message, NotificationType, RelatedModule, RelatedRecordId)
                VALUES ('SUPERVISOR', @Title, @Message, 'PATTHY_HARVEST_REMINDER', 'Saltpans', @SaltpanId);
              `);
          }
        }
      }

      // Map Salt Production value directly to dbo.SaltProduction when not a draft
      const saltMT = Number(e.productionQtyMT ?? e.harvestedSaltMT ?? 0);
      const harvestedMT = Number(e.harvestedSaltMT ?? e.productionQtyMT ?? 0);
      const autoApprovePan = req.user.role === 'MANAGER' || req.user.role === 'MD';
      if (autoApprovePan && !e.isDraft) {
        await new sql.Request(transaction)
          .input('PanEntryId', sql.Int, panEntryId)
          .input('UserId', sql.Int, req.user.userId)
          .query(`UPDATE dbo.PanDailyEntries SET ApprovalStatus = 'APPROVED', ApprovedBy = @UserId, ApprovedAt = SYSUTCDATETIME() WHERE PanEntryId = @PanEntryId`);
      }
      if (!e.isDraft && (saltMT > 0 || harvestedMT > 0)) {
        const saltProdRes = await new sql.Request(transaction)
          .query(`SELECT TOP 1 ProductId FROM dbo.Products WHERE Category = 'SALT' AND IsActive = 1 ORDER BY ProductId`);
        const saltProductId = saltProdRes.recordset[0]?.ProductId;
        if (saltProductId) {
          const spStatus = autoApprovePan ? 'APPROVED' : 'SUBMITTED';
          const spIns = await new sql.Request(transaction)
            .input('ProductionDate', sql.Date, entryDate)
            .input('SaltpanId', sql.Int, saltpanId)
            .input('ProductId', sql.Int, saltProductId)
            .input('ProdQty', sql.Decimal(14, 3), saltMT > 0 ? saltMT : harvestedMT)
            .input('HarvQty', sql.Decimal(14, 3), harvestedMT)
            .input('RecordedBy', sql.Int, req.user.userId)
            .input('Status', sql.NVarChar(30), spStatus)
            .input('Remarks', sql.NVarChar(500), e.remarks ? `Mapped from Pan Data (#${panEntryId}): ${e.remarks}` : `Mapped from Pan Data (#${panEntryId})`)
            .query(`
              INSERT INTO dbo.SaltProduction (
                ProductionDate, SaltpanId, ProductId, ProductionQuantityMT, HarvestedQuantityMT,
                QualityGrade, RecordedBy, Remarks, Status
              )
              OUTPUT INSERTED.*
              VALUES (
                @ProductionDate, @SaltpanId, @ProductId, @ProdQty, @HarvQty,
                'GRADE_A', @RecordedBy, @Remarks, @Status
              );
            `);
          const spRow = spIns.recordset[0];
          if (spRow && autoApprovePan && Number(spRow.ProductionQuantityMT) > 0) {
            await applyStockMovement({
              transaction,
              productId: saltProductId,
              saltpanId,
              transactionType: 'PRODUCTION_RECEIPT',
              quantityMT: spRow.ProductionQuantityMT,
              referenceType: 'SaltProduction',
              referenceId: spRow.SaltProductionId,
              reason: `Approved pan data salt production (#${panEntryId})`,
              idempotencyKey: `APPROVE_SALT_${spRow.SaltProductionId}`,
              userId: req.user.userId,
              approvedBy: req.user.userId,
            });
          } else if (spRow && !autoApprovePan) {
            const appIns = await new sql.Request(transaction)
              .input('RecordId', sql.Int, spRow.SaltProductionId)
              .input('SaltpanId', sql.Int, saltpanId)
              .input('SubmittedBy', sql.Int, req.user.userId)
              .query(`
                INSERT INTO dbo.Approvals (ModuleName, RecordId, SaltpanId, SubmittedBy, CurrentStatus)
                OUTPUT INSERTED.ApprovalId
                VALUES ('SaltProduction', @RecordId, @SaltpanId, @SubmittedBy, 'SUBMITTED')
              `);
            await new sql.Request(transaction)
              .input('ApprovalId', sql.Int, appIns.recordset[0].ApprovalId)
              .input('ActionBy', sql.Int, req.user.userId)
              .query(`INSERT INTO dbo.ApprovalHistory (ApprovalId, Action, FromStatus, ToStatus, ActionBy, Comments) VALUES (@ApprovalId, 'SUBMITTED', 'DRAFT', 'SUBMITTED', @ActionBy, 'Salt production from Pan Data')`);
          }
        }
      }

      // Save validation results & generate alerts for abnormal readings
      for (const r of validation.results) {
        await new sql.Request(transaction)
          .input('PanEntryId', sql.Int, panEntryId)
          .input('RuleName', sql.NVarChar(100), r.ruleName)
          .input('ExpectedValue', sql.NVarChar(100), r.expectedValue)
          .input('ActualValue', sql.NVarChar(100), r.actualValue)
          .input('Status', sql.NVarChar(30), r.status)
          .input('Severity', sql.NVarChar(20), r.severity)
          .input('Message', sql.NVarChar(500), r.message)
          .query(`
            INSERT INTO dbo.ProductionValidationResults (PanEntryId, RuleName, ExpectedValue, ActualValue, Status, Severity, Message)
            VALUES (@PanEntryId, @RuleName, @ExpectedValue, @ActualValue, @Status, @Severity, @Message);
          `);

        if (r.severity !== 'NORMAL') {
          await new sql.Request(transaction)
            .input('PanEntryId', sql.Int, panEntryId)
            .input('SaltpanId', sql.Int, saltpanId)
            .input('AlertType', sql.NVarChar(50), r.ruleName)
            .input('Severity', sql.NVarChar(20), r.severity)
            .input('Title', sql.NVarChar(200), `${r.severity}: ${r.ruleName}`)
            .input('Message', sql.NVarChar(1000), r.message)
            .query(`
              INSERT INTO dbo.ProductionAlerts (PanEntryId, SaltpanId, AlertType, Severity, Title, Message)
              VALUES (@PanEntryId, @SaltpanId, @AlertType, @Severity, @Title, @Message);
            `);

          // Notify Manager, MD, and PA
          for (const roleTarget of ['MANAGER', 'MD', 'PA']) {
            await new sql.Request(transaction)
              .input('RoleTarget', sql.NVarChar(30), roleTarget)
              .input('Title', sql.NVarChar(200), `${r.severity}: ${r.ruleName}`)
              .input('Message', sql.NVarChar(1000), r.message)
              .input('RelatedRecordId', sql.Int, panEntryId)
              .query(`
                INSERT INTO dbo.Notifications (RoleTarget, Title, Message, NotificationType, RelatedModule, RelatedRecordId)
                VALUES (@RoleTarget, @Title, @Message, 'PAN_VALIDATION_ALERT', 'PanDailyEntries', @RelatedRecordId);
              `);
          }
        }
      }

      saved.push({ panEntryId, saltpanId, validationStatus: validation.overallStatus, isPoisonCritical: validation.isPoisonCritical });
    }

    await transaction.commit();
    res.status(201).json({ success: true, message: `${saved.length} pan entry(s) saved`, data: saved });
  } catch (err) {
    try { await transaction.rollback(); } catch (_) {}
    next(err);
  }
};

exports.getPanEntries = async (req, res, next) => {
  try {
    const pool = await getPool();
    const { entryDate, location, panCategory, validationStatus, approvalStatus, search, page = 1, limit = 50 } = req.query;
    const offset = (Number(page) - 1) * Number(limit);

    const request = pool.request();
    request.input('entryDate', sql.Date, entryDate || null);
    request.input('location', sql.NVarChar(150), location || null);
    request.input('panCategory', sql.NVarChar(30), panCategory || null);
    request.input('validationStatus', sql.NVarChar(30), validationStatus || null);
    request.input('approvalStatus', sql.NVarChar(30), approvalStatus || null);
    request.input('search', sql.NVarChar(100), search ? `%${search}%` : null);
    request.input('offset', sql.Int, offset);
    request.input('limit', sql.Int, Number(limit));

    const result = await request.query(`
      SELECT e.*, s.PanNumber, s.PanName, s.Location, u.FullName AS SupervisorName
      FROM dbo.PanDailyEntries e
      INNER JOIN dbo.Saltpans s ON e.SaltpanId = s.SaltpanId
      LEFT JOIN dbo.Users u ON e.SupervisorId = u.UserId
      WHERE (@entryDate IS NULL OR e.EntryDate = @entryDate)
        AND (@location IS NULL OR s.Location = @location)
        AND (@panCategory IS NULL OR e.PanCategory = @panCategory)
        AND (@validationStatus IS NULL OR e.ValidationStatus = @validationStatus)
        AND (@approvalStatus IS NULL OR e.ApprovalStatus = @approvalStatus)
        AND (@search IS NULL OR s.PanNumber LIKE @search OR s.PanName LIKE @search)
      ORDER BY e.EntryDate DESC, e.CreatedAt DESC
      OFFSET @offset ROWS FETCH NEXT @limit ROWS ONLY;
    `);

    res.json({ success: true, data: result.recordset });
  } catch (err) {
    next(err);
  }
};

exports.reviewPanEntry = async (req, res, next) => {
  const pool = await getPool();
  const transaction = new sql.Transaction(pool);
  try {
    const panEntryId = Number(req.params.id);
    const { action, managerRemarks, corrections } = req.body; // action: APPROVED | REJECTED | CORRECTION_REQUESTED

    if (!['APPROVED', 'REJECTED', 'CORRECTION_REQUESTED'].includes(action)) {
      return res.status(400).json({ success: false, message: 'Invalid review action' });
    }

    await transaction.begin();

    // If manager provided auditable corrections, record them without erasing history
    if (Array.isArray(corrections)) {
      for (const c of corrections) {
        await new sql.Request(transaction)
          .input('PanEntryId', sql.Int, panEntryId)
          .input('FieldName', sql.NVarChar(100), c.fieldName)
          .input('OriginalValue', sql.NVarChar(500), String(c.originalValue ?? ''))
          .input('CorrectedValue', sql.NVarChar(500), String(c.correctedValue ?? ''))
          .input('Reason', sql.NVarChar(500), c.reason || managerRemarks || 'Manager correction')
          .input('CorrectedBy', sql.Int, req.user.userId)
          .query(`
            INSERT INTO dbo.ProductionCorrectionHistory (PanEntryId, FieldName, OriginalValue, CorrectedValue, Reason, CorrectedBy)
            VALUES (@PanEntryId, @FieldName, @OriginalValue, @CorrectedValue, @Reason, @CorrectedBy);
          `);
      }
    }

    await new sql.Request(transaction)
      .input('PanEntryId', sql.Int, panEntryId)
      .input('ApprovalStatus', sql.NVarChar(30), action)
      .input('ValidationStatus', sql.NVarChar(30), action === 'APPROVED' ? 'APPROVED' : (action === 'REJECTED' ? 'REJECTED' : 'PENDING MANAGER REVIEW'))
      .input('ApprovedBy', sql.Int, req.user.userId)
      .input('ManagerRemarks', sql.NVarChar(1000), managerRemarks || null)
      .query(`
        UPDATE dbo.PanDailyEntries
        SET ApprovalStatus = @ApprovalStatus,
            ValidationStatus = @ValidationStatus,
            ApprovedBy = @ApprovedBy,
            ApprovedAt = SYSUTCDATETIME(),
            ManagerRemarks = @ManagerRemarks,
            UpdatedAt = SYSUTCDATETIME()
        WHERE PanEntryId = @PanEntryId;
      `);

    if (action === 'APPROVED' || action === 'REJECTED') {
      const linkedSp = await new sql.Request(transaction)
        .input('Marker', sql.NVarChar(100), `Mapped from Pan Data (#${panEntryId})%`)
        .query(`SELECT * FROM dbo.SaltProduction WHERE Remarks LIKE @Marker`);
      for (const sp of linkedSp.recordset) {
        await new sql.Request(transaction)
          .input('SpId', sql.Int, sp.SaltProductionId)
          .input('Status', sql.NVarChar(30), action)
          .query(`UPDATE dbo.SaltProduction SET Status = @Status, UpdatedAt = SYSUTCDATETIME() WHERE SaltProductionId = @SpId`);
        await new sql.Request(transaction)
          .input('RecordId', sql.Int, sp.SaltProductionId)
          .input('Status', sql.NVarChar(30), action)
          .input('UserId', sql.Int, req.user.userId)
          .query(`
            UPDATE dbo.Approvals
            SET CurrentStatus = @Status, ActionBy = @UserId, ActionAt = SYSUTCDATETIME(), UpdatedAt = SYSUTCDATETIME()
            WHERE ModuleName = 'SaltProduction' AND RecordId = @RecordId AND CurrentStatus IN ('SUBMITTED', 'UNDER_REVIEW')
          `);
        if (action === 'APPROVED' && Number(sp.ProductionQuantityMT) > 0) {
          await applyStockMovement({
            transaction,
            productId: sp.ProductId,
            saltpanId: sp.SaltpanId,
            transactionType: 'PRODUCTION_RECEIPT',
            quantityMT: sp.ProductionQuantityMT,
            referenceType: 'SaltProduction',
            referenceId: sp.SaltProductionId,
            reason: `Manager approved pan data salt production (#${panEntryId})`,
            idempotencyKey: `APPROVE_SALT_${sp.SaltProductionId}`,
            userId: req.user.userId,
            approvedBy: req.user.userId,
          });
        }
      }
      if (action === 'APPROVED') {
        await createNotification({
          transaction,
          roleTarget: 'MD',
          title: `Pan Entry #${panEntryId} Approved`,
          message: `Manager ${req.user.fullName} approved Pan Data entry #${panEntryId}. Mapped to MD Dashboard.`,
          notificationType: 'APPROVAL',
          relatedModule: 'PanDailyEntries',
          relatedRecordId: panEntryId,
        });
      }
    }

    await transaction.commit();
    res.json({ success: true, message: `Entry ${action.toLowerCase()} successfully` });
  } catch (err) {
    try { await transaction.rollback(); } catch (_) {}
    next(err);
  }
};

exports.getAlerts = async (req, res, next) => {
  try {
    const pool = await getPool();
    const { acknowledged } = req.query;
    const result = await pool.request()
      .input('ack', sql.Bit, acknowledged === undefined ? null : (acknowledged === 'true' ? 1 : 0))
      .query(`
        SELECT TOP 100 a.*, s.PanNumber, s.PanName, s.Location
        FROM dbo.ProductionAlerts a
        INNER JOIN dbo.Saltpans s ON a.SaltpanId = s.SaltpanId
        WHERE (@ack IS NULL OR a.IsAcknowledged = @ack)
        ORDER BY a.CreatedAt DESC;
      `);
    res.json({ success: true, data: result.recordset });
  } catch (err) {
    next(err);
  }
};

exports.acknowledgeAlert = async (req, res, next) => {
  try {
    const pool = await getPool();
    const alertId = Number(req.params.alertId);
    const { correctiveAction } = req.body;
    await pool.request()
      .input('AlertId', sql.Int, alertId)
      .input('UserId', sql.Int, req.user.userId)
      .input('CorrectiveAction', sql.NVarChar(1000), correctiveAction || null)
      .query(`
        UPDATE dbo.ProductionAlerts
        SET IsAcknowledged = 1, AcknowledgedBy = @UserId, AcknowledgedAt = SYSUTCDATETIME(), CorrectiveAction = @CorrectiveAction
        WHERE AlertId = @AlertId;
      `);
    res.json({ success: true, message: 'Alert acknowledged' });
  } catch (err) {
    next(err);
  }
};
