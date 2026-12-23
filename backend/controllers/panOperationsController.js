const { getPool, sql } = require('../config/db');
const { applyStockMovement } = require('../services/stockService');
const { createNotification } = require('../utils/notificationHelper');
const { getOperationalRules } = require('../services/alertService');
const { hasSaltpanAccess } = require('../middleware/rbac');
const { analyzePipeImage, resolveUploadFilePath } = require('../services/pipeInspectionService');
const { enrichEntriesWithS3Photos, enrichPipeInspectionsWithS3Photos } = require('../services/s3Service');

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
  const rules = await getOperationalRules(transaction);
  const effectiveCategory = String(entry.panCategory || panMaster?.PanCategory || 'PATTHY').toUpperCase();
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

  // 2. Patthy Degree Validation (System Settings + Target Override)
  if (effectiveCategory === 'PATTHY' && degree != null) {
    const minD = target?.PatthyMinDegree ?? rules.crystallizerDensityMin ?? 24;
    const maxD = target?.PatthyMaxDegree ?? rules.crystallizerDensityMax ?? 26;
    const poisonD = target?.PatthyPoisonThreshold ?? rules.crystallizerDensityMax ?? 26;

    if (degree > poisonD) {
      isPoisonCritical = true;
      addResult('Patthy Degree Range', `${minD}° - ${maxD}° Bé`, `${degree}° Bé`, 'CRITICAL', 'CRITICAL',
        `POISON / CRITICAL: Patthy degree ${degree}° Bé exceeds ${poisonD}° Bé threshold! Immediate action required.`);
    } else if (degree < rules.densityMinBe || degree > rules.densityMaxBe) {
      addResult('Patthy Density (System Setting)', `${rules.densityMinBe}° - ${rules.densityMaxBe}° Bé`, `${degree}° Bé`, 'OUT OF RANGE', 'HIGH',
        `Patthy density ${degree}° Bé is outside system setting range (${rules.densityMinBe}° - ${rules.densityMaxBe}° Bé).`);
    } else if (degree < minD) {
      addResult('Patthy Degree Range', `${minD}° - ${maxD}° Bé`, `${degree}° Bé`, 'WITHIN RANGE', 'NORMAL',
        `Patthy degree ${degree}° Bé recorded (forming toward ${minD}° - ${maxD}° Bé).`);
    } else {
      addResult('Patthy Degree Range', `${minD}° - ${maxD}° Bé`, `${degree}° Bé`, 'WITHIN RANGE', 'NORMAL',
        `Patthy degree ${degree}° Bé is within configured range.`);
    }
  }

  // 2b. Theppam Density Validation (System Settings: RESERVOIR_DENSITY_MIN_BE..MAX_BE & DENSITY_MIN_BE..MAX_BE)
  if (effectiveCategory === 'THEPPAM' && degree != null) {
    const minThep = Math.max(rules.densityMinBe, rules.reservoirDensityMin);
    const maxThep = Math.min(rules.densityMaxBe, rules.reservoirDensityMax);
    const lowBound = Math.min(minThep, maxThep);
    const highBound = Math.max(minThep, maxThep);
    if (degree < lowBound || degree > highBound) {
      addResult('Theppam Density (System Setting)', `${lowBound}° - ${highBound}° Bé`, `${degree}° Bé`,
        'OUT OF RANGE', 'HIGH',
        `Theppam density ${degree}° Bé is outside system setting range (${lowBound}° - ${highBound}° Bé).`);
    } else {
      addResult('Theppam Density (System Setting)', `${lowBound}° - ${highBound}° Bé`, `${degree}° Bé`,
        'WITHIN RANGE', 'NORMAL', `Theppam density ${degree}° Bé is within system setting range.`);
    }
  }

  // 3. Temperature Validation (PanTarget override or System Setting TEMPERATURE_MAX_C)
  if (entry.temperatureC != null) {
    const tMin = target?.TempMin ?? 0;
    const tMax = target?.TempMax ?? rules.tempMaxC ?? 45;
    if (Number(entry.temperatureC) < tMin || Number(entry.temperatureC) > tMax) {
      addResult('Temperature (System Setting)', `${tMin} - ${tMax} °C`, `${entry.temperatureC} °C`,
        'OUT OF RANGE', 'HIGH', `Temperature ${entry.temperatureC} °C is outside system setting range (${tMin} - ${tMax} °C).`);
    }
  }

  // 4. Water Level Validation (PanTarget -> Master -> System Setting Min/Max per Pan Type)
  const isTheppamCategory = effectiveCategory === 'THEPPAM';
  const sysWlMin = isTheppamCategory ? rules.reservoirWaterMin : rules.crystallizerWaterMin;
  const sysWlMax = isTheppamCategory ? rules.reservoirWaterMax : rules.crystallizerWaterMax;
  const wlMinTarget = target?.WaterLevelMinCm ?? panMaster?.WaterLevelMinCm ?? sysWlMin;
  const wlMaxTarget = target?.WaterLevelMaxCm ?? panMaster?.WaterLevelMaxCm ?? sysWlMax;
  if (entry.waterLevelCm != null && (wlMinTarget != null || wlMaxTarget != null)) {
    const wMin = wlMinTarget ?? 0;
    const wMax = wlMaxTarget ?? 99999;
    if (Number(entry.waterLevelCm) < wMin || Number(entry.waterLevelCm) > wMax) {
      addResult('Water Level (System Setting)', `${wlMinTarget ?? '-'} - ${wlMaxTarget ?? '-'} cm`, `${entry.waterLevelCm} cm`,
        'OUT OF RANGE', 'HIGH', `Water level ${entry.waterLevelCm} cm is outside system setting range (${wlMinTarget ?? '-'} - ${wlMaxTarget ?? '-'} cm).`);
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
      const entryType = String(e.entryType || 'DAILY').toUpperCase() === 'INTERVAL' ? 'INTERVAL' : 'DAILY';

      // Allow Supervisors to update/edit today's entry by passing entryId; block duplicate creates for same pan, type & date
      const existingEntryId = e.panEntryId ? Number(e.panEntryId) : null;
      if (!existingEntryId && !e.isDraft) {
        const dupPanEntry = await new sql.Request(transaction)
          .input('SaltpanId', sql.Int, saltpanId)
          .input('EntryDate', sql.Date, entryDate)
          .input('EntryType', sql.NVarChar(20), entryType)
          .query(`SELECT TOP 1 PanEntryId FROM dbo.PanDailyEntries WHERE SaltpanId = @SaltpanId AND EntryDate = @EntryDate AND EntryType = @EntryType AND IsDraft = 0`);
        if (dupPanEntry.recordset[0]) {
          await transaction.rollback();
          return res.status(409).json({
            success: false,
            message: `Duplicate entry blocked: ${entryType === 'INTERVAL' ? 'Interval' : 'Daily'} pan report already submitted for this pan on ${entryDate}. Use Edit Entry to update it.`,
          });
        }
      }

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

      // Alternating Vertical / Horizontal line rule for Patthy daily entries
      const effectiveLineCat = String(e.panCategory || panMaster?.PanCategory || target?.PanCategory || 'PATTHY').toUpperCase();
      if (!e.isDraft && entryType === 'DAILY' && effectiveLineCat !== 'THEPPAM') {
        const hasV = e.completedVerticalLines != null && e.completedVerticalLines !== '';
        const hasH = e.completedHorizontalLines != null && e.completedHorizontalLines !== '';
        const prevLineRes = await new sql.Request(transaction)
          .input('SaltpanId', sql.Int, saltpanId)
          .input('EntryDate', sql.Date, entryDate)
          .query(`
            SELECT TOP 1 EntryDate, CompletedVerticalLines, CompletedHorizontalLines
            FROM dbo.PanDailyEntries
            WHERE SaltpanId = @SaltpanId
              AND IsDraft = 0
              AND EntryType = 'DAILY'
              AND EntryDate < @EntryDate
              AND (CompletedVerticalLines IS NOT NULL OR CompletedHorizontalLines IS NOT NULL)
            ORDER BY EntryDate DESC, CreatedAt DESC
          `);
        const prevLine = prevLineRes.recordset[0] || null;
        const prevDateStr = prevLine?.EntryDate instanceof Date
          ? prevLine.EntryDate.toISOString().slice(0, 10)
          : (prevLine?.EntryDate ? String(prevLine.EntryDate).slice(0, 10) : null);
        const prevType = prevLine
          ? (prevLine.CompletedVerticalLines != null && prevLine.CompletedHorizontalLines == null
              ? 'VERTICAL'
              : prevLine.CompletedHorizontalLines != null && prevLine.CompletedVerticalLines == null
                ? 'HORIZONTAL'
                : (prevLine.CompletedVerticalLines != null ? 'VERTICAL' : 'HORIZONTAL'))
          : null;
        const expectedType = prevType === 'VERTICAL' ? 'HORIZONTAL' : prevType === 'HORIZONTAL' ? 'VERTICAL' : null;
        const actualType = hasV && !hasH ? 'VERTICAL' : hasH && !hasV ? 'HORIZONTAL' : (hasV && hasH ? 'BOTH' : 'NONE');

        if (!hasV && !hasH) {
          validation.overallStatus = 'OUT OF RANGE';
          validation.results.push({
            ruleName: 'Line Alternation Rule',
            expectedValue: expectedType || 'VERTICAL or HORIZONTAL',
            actualValue: 'NOT ENTERED',
            status: 'INVALID',
            severity: 'HIGH',
            message: expectedType
              ? `Line count missing: previous entry (${prevDateStr}) was ${prevType}, so today must be ${expectedType}.`
              : 'Line count missing: please enter either Vertical or Horizontal line count.',
          });
        } else if (expectedType && actualType !== expectedType) {
          validation.overallStatus = 'OUT OF RANGE';
          validation.results.push({
            ruleName: 'Line Alternation Rule',
            expectedValue: expectedType,
            actualValue: actualType,
            status: 'INVALID',
            severity: 'HIGH',
            message: `Alternating rule violation: previous entry (${prevDateStr}) was ${prevType}, so today must be ${expectedType}.`,
          });
        } else {
          validation.results.push({
            ruleName: 'Line Alternation Rule',
            expectedValue: expectedType || 'VERTICAL or HORIZONTAL',
            actualValue: actualType,
            status: 'WITHIN RANGE',
            severity: 'NORMAL',
            message: `Alternating line rule satisfied (${actualType}${prevDateStr ? ` after ${prevType} on ${prevDateStr}` : ''}).`,
          });
        }
      }

      // Auto-calculate work completion %
      let workPct = e.workCompletionPct ?? null;
      if (workPct == null && (e.totalVerticalLines || e.totalHorizontalLines)) {
        const total = (e.totalVerticalLines || 0) + (e.totalHorizontalLines || 0);
        const done = (e.completedVerticalLines || 0) + (e.completedHorizontalLines || 0);
        if (total > 0) workPct = Number(((done / total) * 100).toFixed(2));
      }

      const settingsRows = await new sql.Request(transaction).query(`
        SELECT SettingKey, SettingValue FROM dbo.ReportSettings
        WHERE SettingKey IN ('SALT_HARVESTING_PERIOD_DAYS', 'MEASUREMENT_PERIOD_DAYS')
      `);
      const sMap = Object.fromEntries(settingsRows.recordset.map((r) => [r.SettingKey, parseInt(r.SettingValue, 10)]));
      const saltHarvestDays = Number.isFinite(sMap.SALT_HARVESTING_PERIOD_DAYS) && sMap.SALT_HARVESTING_PERIOD_DAYS > 0 ? sMap.SALT_HARVESTING_PERIOD_DAYS : 15;
      const measurementDays = Number.isFinite(sMap.MEASUREMENT_PERIOD_DAYS) && sMap.MEASUREMENT_PERIOD_DAYS > 0 ? sMap.MEASUREMENT_PERIOD_DAYS : 7;

      const waterSupplyDone = Boolean(e.waterSupplyDone);
      const waterSuppliedDate = waterSupplyDone && e.waterSuppliedDate ? e.waterSuppliedDate : null;
      let expectedHarvestDate = null;
      if ((e.panCategory || target?.PanCategory || 'PATTHY') === 'PATTHY' && waterSupplyDone && waterSuppliedDate) {
        const d = new Date(waterSuppliedDate);
        d.setUTCDate(d.getUTCDate() + saltHarvestDays);
        expectedHarvestDate = d.toISOString().slice(0, 10);
      }

      if (existingEntryId) {
        await new sql.Request(transaction)
          .input('PanEntryId', sql.Int, existingEntryId)
          .input('EntryType', sql.NVarChar(20), entryType)
          .input('PanWidthM', sql.Decimal(10, 2), e.panWidthM ?? null)
          .input('PanHeightM', sql.Decimal(10, 2), e.panHeightM ?? null)
          .input('CompletedVerticalLines', sql.Int, e.completedVerticalLines ?? null)
          .input('CompletedHorizontalLines', sql.Int, e.completedHorizontalLines ?? null)
          .input('WaterLevelCm', sql.Decimal(10, 2), e.waterLevelCm ?? null)
          .input('WaterDepth', sql.Decimal(10, 3), e.waterDepth ?? e.waterLevelCm ?? null)
          .input('WaterInflowKL', sql.Decimal(12, 2), e.waterInflowKL ?? null)
          .input('CurrentDegree', sql.Decimal(5, 2), e.currentDegree ?? null)
          .input('BrineDensity', sql.Decimal(5, 2), e.brineDensity ?? null)
          .input('TemperatureC', sql.Decimal(5, 2), e.temperatureC ?? null)
          .input('HarvestedSaltMT', sql.Decimal(12, 3), e.harvestedSaltMT ?? null)
          .input('GypsumCollectedMT', sql.Decimal(12, 3), e.gypsumMT ?? null)
          .input('DensityPhotoUrl', sql.NVarChar(500), null)
          .input('TemperaturePhotoUrl', sql.NVarChar(500), null)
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
            SET EntryType = @EntryType, PanWidthM = @PanWidthM, PanHeightM = @PanHeightM,
                CompletedVerticalLines = @CompletedVerticalLines, CompletedHorizontalLines = @CompletedHorizontalLines,
                WaterLevelCm = @WaterLevelCm, WaterDepth = @WaterDepth, WaterInflowKL = @WaterInflowKL, CurrentDegree = @CurrentDegree, BrineDensity = @BrineDensity,
                TemperatureC = @TemperatureC, HarvestedSaltMT = @HarvestedSaltMT, GypsumCollectedMT = @GypsumCollectedMT,
                DensityPhotoUrl = NULL,
                TemperaturePhotoUrl = NULL,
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
        .input('EntryType', sql.NVarChar(20), entryType)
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
        .input('WaterDepth', sql.Decimal(10, 3), e.waterDepth ?? e.waterLevelCm ?? null)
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
        .input('GypsumCollectedMT', sql.Decimal(12, 3), e.gypsumMT ?? null)
        .input('WastageMT', sql.Decimal(12, 3), e.wastageMT ?? null)
        .input('RejectedSaltMT', sql.Decimal(12, 3), e.rejectedSaltMT ?? null)
        .input('MachineDowntimeMins', sql.Int, e.machineDowntimeMins ?? null)
        .input('BreakdownDetails', sql.NVarChar(500), e.breakdownDetails || null)
        .input('Remarks', sql.NVarChar(1000), e.remarks || null)
        .input('PhotoUrls', sql.NVarChar(sql.MAX), null)
        .input('PanWidthM', sql.Decimal(10, 2), e.panWidthM ?? null)
        .input('PanHeightM', sql.Decimal(10, 2), e.panHeightM ?? null)
        .input('DensityPhotoUrl', sql.NVarChar(500), null)
        .input('TemperaturePhotoUrl', sql.NVarChar(500), null)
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
            SaltpanId, TargetId, EntryDate, EntryType, PanCategory, SupervisorId, IsDraft,
            StartingDegree, EndingDegree, CurrentDegree, HeadDegree, TailDegree, DetectedStageNumber,
            BrineDensity, WaterLevelCm, WaterDepth, TemperatureC, PumpRunningStatus, WaterInflowKL, WaterOutflowKL,
            SaltCrystalFormation, GrainSize, SaltBedHeight, SaltQuality, HarvestingStatus, RakingStatus,
            TotalVerticalLines, CompletedVerticalLines, TotalHorizontalLines, CompletedHorizontalLines,
            VerticalHarvestHeight, HorizontalHarvestHeight, CompletedPasses, WorkCompletionPct,
            TotalWorkers, ProductionQtyMT, HarvestedSaltMT, GypsumCollectedMT, WastageMT, RejectedSaltMT,
            MachineDowntimeMins, BreakdownDetails, Remarks, PhotoUrls, PanWidthM, PanHeightM, DensityPhotoUrl, TemperaturePhotoUrl, DensityPhotoLat, DensityPhotoLng, TemperaturePhotoLat, TemperaturePhotoLng, WaterSupplyDone, WaterSuppliedDate, ExpectedHarvestDate, ValidationStatus, IsPoisonCritical
          )
          OUTPUT INSERTED.PanEntryId
          VALUES (
            @SaltpanId, @TargetId, @EntryDate, @EntryType, @PanCategory, @SupervisorId, @IsDraft,
            @StartingDegree, @EndingDegree, @CurrentDegree, @HeadDegree, @TailDegree, @DetectedStageNumber,
            @BrineDensity, @WaterLevelCm, @WaterDepth, @TemperatureC, @PumpRunningStatus, @WaterInflowKL, @WaterOutflowKL,
            @SaltCrystalFormation, @GrainSize, @SaltBedHeight, @SaltQuality, @HarvestingStatus, @RakingStatus,
            @TotalVerticalLines, @CompletedVerticalLines, @TotalHorizontalLines, @CompletedHorizontalLines,
            @VerticalHarvestHeight, @HorizontalHarvestHeight, @CompletedPasses, @WorkCompletionPct,
            @TotalWorkers, @ProductionQtyMT, @HarvestedSaltMT, @GypsumCollectedMT, @WastageMT, @RejectedSaltMT,
            @MachineDowntimeMins, @BreakdownDetails, @Remarks, @PhotoUrls, @PanWidthM, @PanHeightM, @DensityPhotoUrl, @TemperaturePhotoUrl, @DensityPhotoLat, @DensityPhotoLng, @TemperaturePhotoLat, @TemperaturePhotoLng, @WaterSupplyDone, @WaterSuppliedDate, @ExpectedHarvestDate, @ValidationStatus, @IsPoisonCritical
          );
        `);

      const panEntryId = insertRes.recordset[0].PanEntryId;

      if (e.waterDepth != null || e.waterLevelCm != null) {
        await new sql.Request(transaction)
          .input('SaltpanId', sql.Int, saltpanId)
          .query(`DELETE FROM dbo.Notifications WHERE RelatedModule = 'WaterLevelPeriodAlert' AND RelatedRecordId = @SaltpanId`);
      }

      // Sync latest Water Supply & 15-day Harvest Reminder Date (DAILY) or 7-day NextIntervalDueDate (INTERVAL) onto dbo.Saltpans
      if (!e.isDraft && entryType === 'DAILY') {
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
            const msg = `PATTHY SALT HARVEST REMINDER: ${panMaster?.Location || ''} / ${panMaster?.PanNumber || saltpanId} reached ${saltHarvestDays} days from water supply (${waterSuppliedDate}). Harvest Date is TODAY (${expectedHarvestDate}).`;
            await new sql.Request(transaction)
              .input('Title', sql.NVarChar(200), `Patthy Salt Harvest Reminder (${saltHarvestDays} Days)`)
              .input('Message', sql.NVarChar(1000), msg)
              .input('SaltpanId', sql.Int, saltpanId)
              .query(`
                IF NOT EXISTS (
                  SELECT 1 FROM dbo.Notifications
                  WHERE RelatedModule = 'Saltpans' AND RelatedRecordId = @SaltpanId
                    AND NotificationType = 'PATTHY_HARVEST_REMINDER'
                    AND CAST(CreatedAt AS DATE) = CAST(GETDATE() AS DATE)
                )
                INSERT INTO dbo.Notifications (RoleTarget, Title, Message, NotificationType, RelatedModule, RelatedRecordId)
                VALUES ('SUPERVISOR', @Title, @Message, 'PATTHY_HARVEST_REMINDER', 'Saltpans', @SaltpanId);
              `);
          }
        }
      } else if (!e.isDraft && entryType === 'INTERVAL') {
        const nextInterval = new Date(entryDate);
        nextInterval.setUTCDate(nextInterval.getUTCDate() + measurementDays);
        const nextIntervalIso = nextInterval.toISOString().slice(0, 10);
        await new sql.Request(transaction)
          .input('SaltpanId', sql.Int, saltpanId)
          .input('LastIntervalDate', sql.Date, entryDate)
          .input('NextIntervalDate', sql.Date, nextIntervalIso)
          .query(`
            UPDATE dbo.Saltpans
            SET LastIntervalEntryDate = @LastIntervalDate,
                NextIntervalDueDate = @NextIntervalDate,
                UpdatedAt = SYSUTCDATETIME()
            WHERE SaltpanId = @SaltpanId;
          `);
      }

      // Map Salt Production, Gypsum, Water Level/Supplied & Brine Density directly to their respective ERP modules
      const saltMT = Number(e.productionQtyMT ?? e.harvestedSaltMT ?? 0);
      const harvestedMT = Number(e.harvestedSaltMT ?? e.productionQtyMT ?? 0);
      const gypsumMT = Number(e.gypsumMT ?? 0);
      const waterInflowKL = Number(e.waterInflowKL ?? 0);
      const autoApprovePan = req.user.role === 'MANAGER' || req.user.role === 'MD';
      const mappedMarker = `Mapped from Pan Data (#${panEntryId})`;
      const mappedRemarks = e.remarks ? `${mappedMarker}: ${e.remarks}` : mappedMarker;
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
          const existingSp = await new sql.Request(transaction)
            .input('Marker', sql.NVarChar(100), `${mappedMarker}%`)
            .query(`SELECT TOP 1 * FROM dbo.SaltProduction WHERE Remarks LIKE @Marker`);
          let spRow = existingSp.recordset[0] || null;
          if (spRow) {
            const spUpd = await new sql.Request(transaction)
              .input('Id', sql.Int, spRow.SaltProductionId)
              .input('ProductionDate', sql.Date, entryDate)
              .input('ProdQty', sql.Decimal(14, 3), saltMT > 0 ? saltMT : harvestedMT)
              .input('HarvQty', sql.Decimal(14, 3), harvestedMT)
              .input('Remarks', sql.NVarChar(500), mappedRemarks)
              .query(`
                UPDATE dbo.SaltProduction
                SET ProductionDate = @ProductionDate, ProductionQuantityMT = @ProdQty, HarvestedQuantityMT = @HarvQty, Remarks = @Remarks, UpdatedAt = SYSUTCDATETIME()
                OUTPUT INSERTED.*
                WHERE SaltProductionId = @Id
              `);
            spRow = spUpd.recordset[0];
          } else {
            const spIns = await new sql.Request(transaction)
              .input('ProductionDate', sql.Date, entryDate)
              .input('SaltpanId', sql.Int, saltpanId)
              .input('ProductId', sql.Int, saltProductId)
              .input('ProdQty', sql.Decimal(14, 3), saltMT > 0 ? saltMT : harvestedMT)
              .input('HarvQty', sql.Decimal(14, 3), harvestedMT)
              .input('RecordedBy', sql.Int, req.user.userId)
              .input('Status', sql.NVarChar(30), spStatus)
              .input('Remarks', sql.NVarChar(500), mappedRemarks)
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
            spRow = spIns.recordset[0];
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
      }

      // 2. Map Gypsum to dbo.GypsumEntries
      if (!e.isDraft && gypsumMT > 0) {
        const gypStatus = autoApprovePan ? 'APPROVED' : 'SUBMITTED';
        const existingGyp = await new sql.Request(transaction)
          .input('Marker', sql.NVarChar(100), `${mappedMarker}%`)
          .query(`SELECT TOP 1 * FROM dbo.GypsumEntries WHERE Remarks LIKE @Marker`);
        if (existingGyp.recordset[0]) {
          await new sql.Request(transaction)
            .input('Id', sql.Int, existingGyp.recordset[0].GypsumEntryId)
            .input('EntryDate', sql.Date, entryDate)
            .input('Qty', sql.Decimal(14, 3), gypsumMT)
            .input('Remarks', sql.NVarChar(500), mappedRemarks)
            .query(`
              UPDATE dbo.GypsumEntries
              SET EntryDate = @EntryDate, CollectedQuantityMT = @Qty, Remarks = @Remarks, UpdatedAt = SYSUTCDATETIME()
              WHERE GypsumEntryId = @Id
            `);
        } else {
          const gypIns = await new sql.Request(transaction)
            .input('EntryDate', sql.Date, entryDate)
            .input('SaltpanId', sql.Int, saltpanId)
            .input('CollectionArea', sql.NVarChar(120), panMaster?.Location || null)
            .input('CollectedQuantityMT', sql.Decimal(14, 3), gypsumMT)
            .input('RecordedBy', sql.Int, req.user.userId)
            .input('Status', sql.NVarChar(30), gypStatus)
            .input('Remarks', sql.NVarChar(500), mappedRemarks)
            .query(`
              INSERT INTO dbo.GypsumEntries (
                EntryDate, SaltpanId, CollectionArea, FormationQuantityMT, CollectedQuantityMT,
                QualityGrade, RecordedBy, Remarks, Status
              )
              OUTPUT INSERTED.*
              VALUES (
                @EntryDate, @SaltpanId, @CollectionArea, 0, @CollectedQuantityMT,
                'Commercial-85%', @RecordedBy, @Remarks, @Status
              );
            `);
          const gypRow = gypIns.recordset[0];
          if (gypRow && autoApprovePan) {
            const gypProdRes = await new sql.Request(transaction)
              .query(`SELECT TOP 1 ProductId FROM dbo.Products WHERE Category = 'GYPSUM' AND IsActive = 1 ORDER BY ProductId`);
            if (gypProdRes.recordset[0]) {
              await applyStockMovement({
                transaction,
                productId: gypProdRes.recordset[0].ProductId,
                saltpanId,
                transactionType: 'GYPSUM_COLLECTION',
                quantityMT: gypRow.CollectedQuantityMT,
                referenceType: 'GypsumEntries',
                referenceId: gypRow.GypsumEntryId,
                reason: `Approved pan data gypsum collection (#${panEntryId})`,
                idempotencyKey: `APPROVE_GYP_${gypRow.GypsumEntryId}`,
                userId: req.user.userId,
                approvedBy: req.user.userId,
              });
            }
          } else if (gypRow && !autoApprovePan) {
            const gAppIns = await new sql.Request(transaction)
              .input('RecordId', sql.Int, gypRow.GypsumEntryId)
              .input('SaltpanId', sql.Int, saltpanId)
              .input('SubmittedBy', sql.Int, req.user.userId)
              .query(`
                INSERT INTO dbo.Approvals (ModuleName, RecordId, SaltpanId, SubmittedBy, CurrentStatus)
                OUTPUT INSERTED.ApprovalId
                VALUES ('GypsumEntries', @RecordId, @SaltpanId, @SubmittedBy, 'SUBMITTED')
              `);
            await new sql.Request(transaction)
              .input('ApprovalId', sql.Int, gAppIns.recordset[0].ApprovalId)
              .input('ActionBy', sql.Int, req.user.userId)
              .query(`INSERT INTO dbo.ApprovalHistory (ApprovalId, Action, FromStatus, ToStatus, ActionBy, Comments) VALUES (@ApprovalId, 'SUBMITTED', 'DRAFT', 'SUBMITTED', @ActionBy, 'Gypsum collection from Pan Data')`);
          }
        }
      }

      // 3. Map Water Level & Water Supplied to dbo.DailyWaterEntries & dbo.Saltpans
      if (!e.isDraft && (e.waterLevelCm != null || waterInflowKL > 0 || waterSupplyDone)) {
        const wStatus = autoApprovePan ? 'APPROVED' : 'SUBMITTED';
        const wlCm = Number(e.waterLevelCm ?? 0);
        const panVolRes = await new sql.Request(transaction)
          .input('SaltpanId', sql.Int, saltpanId)
          .query(`SELECT ISNULL(CurrentWaterVolKL, 0) AS CurrentWaterVolKL FROM dbo.Saltpans WHERE SaltpanId = @SaltpanId`);
        const curVol = Number(panVolRes.recordset[0]?.CurrentWaterVolKL || 0);
        const existingWater = await new sql.Request(transaction)
          .input('Marker', sql.NVarChar(100), `${mappedMarker}%`)
          .query(`SELECT TOP 1 * FROM dbo.DailyWaterEntries WHERE Remarks LIKE @Marker`);
        if (existingWater.recordset[0]) {
          const ew = existingWater.recordset[0];
          const newClosing = Number(ew.OpeningBalanceKL || 0) + waterInflowKL - Number(ew.OutflowKL || 0) - Number(ew.LossKL || 0);
          await new sql.Request(transaction)
            .input('Id', sql.Int, ew.WaterEntryId)
            .input('EntryDate', sql.Date, entryDate)
            .input('IntakeKL', sql.Decimal(14, 2), waterInflowKL)
            .input('ClosingKL', sql.Decimal(14, 2), newClosing)
            .input('WaterLevelCm', sql.Decimal(10, 2), wlCm)
            .input('Remarks', sql.NVarChar(400), mappedRemarks)
            .query(`
              UPDATE dbo.DailyWaterEntries
              SET EntryDate = @EntryDate, IntakeKL = @IntakeKL, ClosingBalanceKL = @ClosingKL,
                  WaterLevelCm = @WaterLevelCm, Remarks = @Remarks, UpdatedAt = SYSUTCDATETIME()
              WHERE WaterEntryId = @Id
            `);
          await new sql.Request(transaction)
            .input('SaltpanId', sql.Int, saltpanId)
            .input('Vol', sql.Decimal(14, 2), newClosing)
            .input('Level', sql.Decimal(10, 2), wlCm)
            .query(`UPDATE dbo.Saltpans SET CurrentWaterVolKL = @Vol, CurrentWaterLevelCm = @Level, UpdatedAt = SYSUTCDATETIME() WHERE SaltpanId = @SaltpanId`);
        } else {
          const closingVol = curVol + waterInflowKL;
          await new sql.Request(transaction)
            .input('EntryDate', sql.Date, entryDate)
            .input('SaltpanId', sql.Int, saltpanId)
            .input('OpeningKL', sql.Decimal(14, 2), curVol)
            .input('IntakeKL', sql.Decimal(14, 2), waterInflowKL)
            .input('ClosingKL', sql.Decimal(14, 2), closingVol)
            .input('WaterLevelCm', sql.Decimal(10, 2), wlCm)
            .input('RecordedBy', sql.Int, req.user.userId)
            .input('Status', sql.NVarChar(30), wStatus)
            .input('Remarks', sql.NVarChar(400), mappedRemarks)
            .query(`
              INSERT INTO dbo.DailyWaterEntries (
                EntryDate, ReservoirId, SaltpanId, OpeningBalanceKL, IntakeKL, OutflowKL, LossKL,
                ClosingBalanceKL, WaterLevelCm, RecordedBy, Remarks, Status
              )
              VALUES (
                @EntryDate, NULL, @SaltpanId, @OpeningKL, @IntakeKL, 0, 0,
                @ClosingKL, @WaterLevelCm, @RecordedBy, @Remarks, @Status
              )
            `);
          await new sql.Request(transaction)
            .input('SaltpanId', sql.Int, saltpanId)
            .input('Vol', sql.Decimal(14, 2), closingVol)
            .input('Level', sql.Decimal(10, 2), wlCm)
            .query(`UPDATE dbo.Saltpans SET CurrentWaterVolKL = @Vol, CurrentWaterLevelCm = @Level, UpdatedAt = SYSUTCDATETIME() WHERE SaltpanId = @SaltpanId`);
        }
      }

      // 4. Map Brine Density & Temperature to dbo.PanReadings
      const densityVal = e.currentDegree ?? e.brineDensity ?? null;
      if (!e.isDraft && (densityVal != null || e.temperatureC != null)) {
        const dStatus = autoApprovePan ? 'APPROVED' : 'SUBMITTED';
        const isAbn = validation.isPoisonCritical || ['CRITICAL', 'OUT OF RANGE'].includes(validation.overallStatus) ? 1 : 0;
        const wlCm = Number(e.waterLevelCm ?? 0);
        const existingPr = await new sql.Request(transaction)
          .input('Marker', sql.NVarChar(100), `${mappedMarker}%`)
          .query(`SELECT TOP 1 ReadingId FROM dbo.PanReadings WHERE Remarks LIKE @Marker`);
        if (existingPr.recordset[0]) {
          await new sql.Request(transaction)
            .input('Id', sql.Int, existingPr.recordset[0].ReadingId)
            .input('ReadingDate', sql.Date, entryDate)
            .input('DensityBe', sql.Decimal(6, 2), Number(densityVal ?? 0))
            .input('WaterLevelCm', sql.Decimal(10, 2), wlCm)
            .input('TemperatureC', sql.Decimal(5, 2), e.temperatureC ?? null)
            .input('IsAbnormal', sql.Bit, isAbn)
            .input('Remarks', sql.NVarChar(400), mappedRemarks)
            .query(`
              UPDATE dbo.PanReadings
              SET ReadingDate = @ReadingDate, DensityBe = @DensityBe, WaterLevelCm = @WaterLevelCm,
                  TemperatureC = @TemperatureC, IsAbnormal = @IsAbnormal, Remarks = @Remarks, UpdatedAt = SYSUTCDATETIME()
              WHERE ReadingId = @Id
            `);
        } else {
          await new sql.Request(transaction)
            .input('ReadingDate', sql.Date, entryDate)
            .input('SaltpanId', sql.Int, saltpanId)
            .input('DensityBe', sql.Decimal(6, 2), Number(densityVal ?? 0))
            .input('WaterLevelCm', sql.Decimal(10, 2), wlCm)
            .input('TemperatureC', sql.Decimal(5, 2), e.temperatureC ?? null)
            .input('IsAbnormal', sql.Bit, isAbn)
            .input('RecordedBy', sql.Int, req.user.userId)
            .input('Status', sql.NVarChar(30), dStatus)
            .input('Remarks', sql.NVarChar(400), mappedRemarks)
            .query(`
              INSERT INTO dbo.PanReadings (
                ReadingDate, SaltpanId, ReadingTime, SessionType, DensityBe,
                WaterLevelCm, TemperatureC, WeatherCondition, IsAbnormal, RecordedBy, Remarks, Status
              )
              VALUES (
                @ReadingDate, @SaltpanId, CAST(SYSUTCDATETIME() AS TIME), 'MORNING', @DensityBe,
                @WaterLevelCm, @TemperatureC, 'Sunny', @IsAbnormal, @RecordedBy, @Remarks, @Status
              )
            `);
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

    const enriched = await enrichEntriesWithS3Photos(result.recordset || []);
    res.json({ success: true, data: enriched });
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
      const linkedGyp = await new sql.Request(transaction)
        .input('Marker', sql.NVarChar(100), `Mapped from Pan Data (#${panEntryId})%`)
        .query(`SELECT * FROM dbo.GypsumEntries WHERE Remarks LIKE @Marker`);
      for (const gyp of linkedGyp.recordset) {
        await new sql.Request(transaction)
          .input('GypId', sql.Int, gyp.GypsumEntryId)
          .input('Status', sql.NVarChar(30), action)
          .query(`UPDATE dbo.GypsumEntries SET Status = @Status, UpdatedAt = SYSUTCDATETIME() WHERE GypsumEntryId = @GypId`);
        await new sql.Request(transaction)
          .input('RecordId', sql.Int, gyp.GypsumEntryId)
          .input('Status', sql.NVarChar(30), action)
          .input('UserId', sql.Int, req.user.userId)
          .query(`
            UPDATE dbo.Approvals
            SET CurrentStatus = @Status, ActionBy = @UserId, ActionAt = SYSUTCDATETIME(), UpdatedAt = SYSUTCDATETIME()
            WHERE ModuleName = 'GypsumEntries' AND RecordId = @RecordId AND CurrentStatus IN ('SUBMITTED', 'UNDER_REVIEW')
          `);
        if (action === 'APPROVED' && Number(gyp.CollectedQuantityMT) > 0) {
          const gypProdRes = await new sql.Request(transaction)
            .query(`SELECT TOP 1 ProductId FROM dbo.Products WHERE Category = 'GYPSUM' AND IsActive = 1 ORDER BY ProductId`);
          if (gypProdRes.recordset[0]) {
            await applyStockMovement({
              transaction,
              productId: gypProdRes.recordset[0].ProductId,
              saltpanId: gyp.SaltpanId,
              transactionType: 'GYPSUM_COLLECTION',
              quantityMT: gyp.CollectedQuantityMT,
              referenceType: 'GypsumEntries',
              referenceId: gyp.GypsumEntryId,
              reason: `Manager approved pan data gypsum collection (#${panEntryId})`,
              idempotencyKey: `APPROVE_GYP_${gyp.GypsumEntryId}`,
              userId: req.user.userId,
              approvedBy: req.user.userId,
            });
          }
        }
      }

      await new sql.Request(transaction)
        .input('Marker', sql.NVarChar(100), `Mapped from Pan Data (#${panEntryId})%`)
        .input('Status', sql.NVarChar(30), action)
        .query(`
          UPDATE dbo.DailyWaterEntries SET Status = @Status, UpdatedAt = SYSUTCDATETIME() WHERE Remarks LIKE @Marker;
          UPDATE dbo.PanReadings SET Status = @Status, UpdatedAt = SYSUTCDATETIME() WHERE Remarks LIKE @Marker;
        `);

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
    const enriched = await enrichEntriesWithS3Photos(result.recordset || []);
    res.json({ success: true, data: enriched });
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

exports.listPipeInspections = async (req, res, next) => {
  try {
    const pool = await getPool();
    const saltpanId = req.query.saltpanId ? Number(req.query.saltpanId) : null;
    const aiStatus = (req.query.aiStatus || '').trim().toUpperCase() || null;
    const conds = ['1 = 1'];
    const request = pool.request()
      .input('SaltpanId', sql.Int, saltpanId)
      .input('AiStatus', sql.NVarChar(20), aiStatus);

    if (saltpanId) conds.push('p.SaltpanId = @SaltpanId');
    if (aiStatus) conds.push('p.AiStatus = @AiStatus');

    if (req.user.role === 'SUPERVISOR') {
      const assignedIds = (req.user.assignedSaltpanIds || []).map(Number).filter(Boolean);
      if (assignedIds.length === 0) {
        return res.json({ success: true, data: [] });
      }
      conds.push(`p.SaltpanId IN (${assignedIds.join(',')})`);
    }

    const r = await request.query(`
      SELECT TOP 100 p.*, s.PanNumber, s.PanName, s.Location, s.PlotId, s.PanCategory,
             lp.PlotName, u.FullName AS UploadedByName
      FROM dbo.PanPipeInspections p
      INNER JOIN dbo.Saltpans s ON s.SaltpanId = p.SaltpanId
      LEFT JOIN dbo.LocationPlots lp ON lp.PlotId = s.PlotId
      INNER JOIN dbo.Users u ON u.UserId = p.UploadedBy
      WHERE ${conds.join(' AND ')}
      ORDER BY p.InspectionDate DESC, p.InspectionId DESC
    `);

    const rowsWithPhoto = await enrichPipeInspectionsWithS3Photos(r.recordset || []);
    res.json({ success: true, data: rowsWithPhoto });
  } catch (err) {
    next(err);
  }
};

exports.createPipeInspection = async (req, res, next) => {
  const pool = await getPool();
  const transaction = new sql.Transaction(pool);
  try {
    const {
      saltpanId,
      inspectionDate,
      photoUrl,
      remarks = null,
      clientMetrics = null,
    } = req.body;

    const sid = Number(saltpanId);
    const trimmedPhotoUrl = String(photoUrl || '').trim();
    if (!sid || !trimmedPhotoUrl) {
      return res.status(400).json({ success: false, message: 'saltpanId and an uploaded pipe photoUrl are required' });
    }
    if (!resolveUploadFilePath(trimmedPhotoUrl)) {
      return res.status(400).json({ success: false, message: 'Uploaded pipe photo file not found on server. Please upload a valid pipe photo first.' });
    }
    if (!hasSaltpanAccess(req.user, sid)) {
      return res.status(403).json({ success: false, message: 'You do not have access to the selected saltpan' });
    }

    const iDate = inspectionDate || new Date().toISOString().slice(0, 10);
    const iMonth = String(iDate).slice(0, 7);

    // Run AI Dirt Detection on the uploaded pipe photo
    const ai = await analyzePipeImage({ photoUrl: trimmedPhotoUrl, clientMetrics });

    await transaction.begin();

    // Prevent exact duplicate CLEAN pipe submission in the same month (allow re-upload if previous was DIRTY or needs cleaning)
    const dupRes = await new sql.Request(transaction)
      .input('SaltpanId', sql.Int, sid)
      .input('InspectionMonth', sql.Char(7), iMonth)
      .input('PhotoUrl', sql.NVarChar(500), photoUrl)
      .query(`
        SELECT TOP 1 InspectionId, AiStatus, PhotoUrl
        FROM dbo.PanPipeInspections
        WHERE SaltpanId = @SaltpanId AND InspectionMonth = @InspectionMonth
        ORDER BY InspectionId DESC
      `);
    const prevSameMonth = dupRes.recordset[0];
    if (prevSameMonth && prevSameMonth.PhotoUrl === photoUrl) {
      await transaction.rollback();
      return res.status(409).json({
        success: false,
        message: 'Duplicate entry blocked: This exact pipe photo has already been analyzed for this month.',
      });
    }
    if (prevSameMonth && prevSameMonth.AiStatus === 'CLEAN' && ai.aiStatus === 'CLEAN') {
      await transaction.rollback();
      return res.status(409).json({
        success: false,
        message: `Duplicate entry blocked: A CLEAN monthly pipe inspection is already recorded for ${iMonth}.`,
      });
    }

    const panRes = await new sql.Request(transaction)
      .input('SaltpanId', sql.Int, sid)
      .query(`SELECT PanNumber, PanName, Location FROM dbo.Saltpans WHERE SaltpanId = @SaltpanId`);
    const pan = panRes.recordset[0] || {};

    const ins = await new sql.Request(transaction)
      .input('SaltpanId', sql.Int, sid)
      .input('InspectionDate', sql.Date, iDate)
      .input('InspectionMonth', sql.Char(7), iMonth)
      .input('PhotoUrl', sql.NVarChar(500), null)
      .input('AiStatus', sql.NVarChar(20), ai.aiStatus)
      .input('DirtPercentage', sql.Decimal(5, 2), ai.dirtPercentage)
      .input('CleanPercentage', sql.Decimal(5, 2), ai.cleanPercentage)
      .input('ConfidencePct', sql.Decimal(5, 2), ai.confidencePct)
      .input('AnalysisEngine', sql.NVarChar(40), ai.analysisEngine)
      .input('DetectedDetails', sql.NVarChar(1000), ai.detectedDetails)
      .input('ActionRecommendation', sql.NVarChar(500), ai.actionRecommendation)
      .input('Remarks', sql.NVarChar(500), remarks || null)
      .input('UploadedBy', sql.Int, req.user.userId)
      .query(`
        INSERT INTO dbo.PanPipeInspections
          (SaltpanId, InspectionDate, InspectionMonth, PhotoUrl, AiStatus, DirtPercentage, CleanPercentage,
           ConfidencePct, AnalysisEngine, DetectedDetails, ActionRecommendation, Remarks, UploadedBy)
        OUTPUT INSERTED.*
        VALUES
          (@SaltpanId, @InspectionDate, @InspectionMonth, @PhotoUrl, @AiStatus, @DirtPercentage, @CleanPercentage,
           @ConfidencePct, @AnalysisEngine, @DetectedDetails, @ActionRecommendation, @Remarks, @UploadedBy)
      `);
    const saved = ins.recordset[0];

    const addOneMonthSafe = (isoDate) => {
      const [y, m, d] = String(isoDate).slice(0, 10).split('-').map(Number);
      const targetYear = m === 12 ? y + 1 : y;
      const targetMonth = m === 12 ? 1 : m + 1;
      const maxDay = new Date(Date.UTC(targetYear, targetMonth, 0)).getUTCDate();
      const clampedDay = Math.min(d, maxDay);
      return `${targetYear}-${String(targetMonth).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`;
    };
    const nextDueIso = addOneMonthSafe(iDate);

    await new sql.Request(transaction)
      .input('SaltpanId', sql.Int, sid)
      .input('InspectionDate', sql.Date, iDate)
      .input('NextDue', sql.Date, nextDueIso)
      .input('Condition', sql.NVarChar(20), ai.aiStatus)
      .query(`
        UPDATE dbo.Saltpans
        SET LastPipeInspectionDate = @InspectionDate,
            NextPipeInspectionDueDate = @NextDue,
            LatestPipeCondition = @Condition,
            UpdatedAt = SYSUTCDATETIME()
        WHERE SaltpanId = @SaltpanId
      `);

    const panLabel = `${pan.Location || ''} ${pan.PanNumber || sid}`.trim();
    const mgrMdTitle = `Monthly Pipe AI Check (${ai.aiStatus}) — ${panLabel}`;
    const mgrMdMsg = `Supervisor ${req.user.fullName || req.user.username} uploaded pipe photo (${photoUrl}) on ${iDate}. AI Verdict: ${ai.aiStatus} (${ai.dirtPercentage}% dirt). ${ai.detectedDetails}`;

    for (const roleTarget of ['MANAGER', 'MD']) {
      await createNotification({
        transaction,
        roleTarget,
        title: mgrMdTitle,
        message: mgrMdMsg,
        notificationType: 'ALERT',
        relatedModule: 'PanPipeInspections',
        relatedRecordId: saved.InspectionId,
      });
    }

    if (ai.aiStatus === 'DIRTY') {
      await createNotification({
        transaction,
        userId: req.user.userId,
        title: `Clean Pipe Required — ${panLabel}`,
        message: ai.actionRecommendation,
        notificationType: 'ALERT',
        relatedModule: 'PanPipeInspections',
        relatedRecordId: saved.InspectionId,
      });
    }

    await transaction.commit();

    res.status(201).json({
      success: true,
      data: saved,
      message: ai.aiStatus === 'DIRTY'
        ? `AI detected the pipe is DIRTY (${ai.dirtPercentage}% dirt). Please clean the pipe and upload a clean photo! Details sent to Manager & MD.`
        : `AI verified pipe is CLEAN (${ai.cleanPercentage}% clear). Inspection details & photo sent to Manager & MD.`,
    });
  } catch (err) {
    try { await transaction.rollback(); } catch (_) {}
    next(err);
  }
};

exports.markPipeCleaned = async (req, res, next) => {
  const pool = await getPool();
  const transaction = new sql.Transaction(pool);
  try {
    const inspectionId = Number(req.params.id);
    const proofPhotoUrl = String(req.body?.proofPhotoUrl || req.body?.photoUrl || '').trim();
    const remarks = req.body?.remarks ? String(req.body.remarks).trim() : 'Cleaned pipe proof photo uploaded';
    const clientMetrics = req.body?.clientMetrics || null;

    if (!proofPhotoUrl) {
      return res.status(400).json({
        success: false,
        message: 'Please upload a photo of the cleaned pipe as proof before marking pipe cleaned.',
      });
    }
    if (!resolveUploadFilePath(proofPhotoUrl)) {
      return res.status(400).json({
        success: false,
        message: 'Cleaned pipe proof photo file was not found on the server. Please upload a valid photo.',
      });
    }

    const existing = await pool.request()
      .input('Id', sql.Int, inspectionId)
      .query(`SELECT p.*, s.PanNumber, s.Location FROM dbo.PanPipeInspections p INNER JOIN dbo.Saltpans s ON s.SaltpanId = p.SaltpanId WHERE p.InspectionId = @Id`);
    const row = existing.recordset[0];
    if (!row) return res.status(404).json({ success: false, message: 'Pipe inspection record not found' });
    if (!hasSaltpanAccess(req.user, row.SaltpanId)) {
      return res.status(403).json({ success: false, message: 'You do not have access to this saltpan' });
    }

    const ai = await analyzePipeImage({ photoUrl: proofPhotoUrl, clientMetrics });
    const todayStr = new Date().toISOString().slice(0, 10);
    const iMonth = todayStr.slice(0, 7);
    const [ny, nm, nd] = todayStr.split('-').map(Number);
    const ty = nm === 12 ? ny + 1 : ny;
    const tm = nm === 12 ? 1 : nm + 1;
    const maxDay = new Date(Date.UTC(ty, tm, 0)).getUTCDate();
    const nextDueStr = `${ty}-${String(tm).padStart(2, '0')}-${String(Math.min(nd, maxDay)).padStart(2, '0')}`;

    await transaction.begin();

    const upd = await new sql.Request(transaction)
      .input('Id', sql.Int, inspectionId)
      .input('ProofPhotoUrl', sql.NVarChar(500), null)
      .query(`
        UPDATE dbo.PanPipeInspections
        SET SupervisorCleaned = 1,
            CleanedProofPhotoUrl = NULL,
            CleanedAt = SYSUTCDATETIME(),
            UpdatedAt = SYSUTCDATETIME()
        OUTPUT INSERTED.*
        WHERE InspectionId = @Id
      `);

    // Insert a fresh AI-verified inspection row for the uploaded cleaned proof photo
    const insRes = await new sql.Request(transaction)
      .input('SaltpanId', sql.Int, row.SaltpanId)
      .input('InspectionDate', sql.Date, todayStr)
      .input('InspectionMonth', sql.Char(7), iMonth)
      .input('PhotoUrl', sql.NVarChar(500), null)
      .input('AiStatus', sql.NVarChar(20), ai.aiStatus)
      .input('DirtPercentage', sql.Decimal(5, 2), ai.dirtPercentage)
      .input('CleanPercentage', sql.Decimal(5, 2), ai.cleanPercentage)
      .input('ConfidencePct', sql.Decimal(5, 2), ai.confidencePct)
      .input('AnalysisEngine', sql.NVarChar(40), ai.analysisEngine)
      .input('DetectedDetails', sql.NVarChar(1000), ai.detectedDetails)
      .input('ActionRecommendation', sql.NVarChar(500), ai.actionRecommendation)
      .input('Remarks', sql.NVarChar(500), remarks)
      .input('UploadedBy', sql.Int, req.user.userId)
      .query(`
        INSERT INTO dbo.PanPipeInspections (
          SaltpanId, InspectionDate, InspectionMonth, PhotoUrl,
          AiStatus, DirtPercentage, CleanPercentage, ConfidencePct, AnalysisEngine,
          DetectedDetails, ActionRecommendation, SupervisorCleaned, Remarks, UploadedBy
        )
        OUTPUT INSERTED.*
        VALUES (
          @SaltpanId, @InspectionDate, @InspectionMonth, @PhotoUrl,
          @AiStatus, @DirtPercentage, @CleanPercentage, @ConfidencePct, @AnalysisEngine,
          @DetectedDetails, @ActionRecommendation, 0, @Remarks, @UploadedBy
        )
      `);
    const proofInspection = insRes.recordset[0];

    await new sql.Request(transaction)
      .input('SaltpanId', sql.Int, row.SaltpanId)
      .input('InspectionDate', sql.Date, todayStr)
      .input('NextDue', sql.Date, nextDueStr)
      .input('Condition', sql.NVarChar(20), ai.aiStatus)
      .query(`
        UPDATE dbo.Saltpans
        SET LastPipeInspectionDate = @InspectionDate,
            NextPipeInspectionDueDate = @NextDue,
            LatestPipeCondition = @Condition,
            UpdatedAt = SYSUTCDATETIME()
        WHERE SaltpanId = @SaltpanId
      `);

    await transaction.commit();

    const panLabel = `${row.Location || ''} ${row.PanNumber}`.trim();
    for (const roleTarget of ['MANAGER', 'MD']) {
      await createNotification({
        roleTarget,
        title: `Pipe Cleaned With Proof (${ai.aiStatus}) — ${panLabel}`,
        message: `Supervisor ${req.user.fullName || req.user.username} marked pipe #${inspectionId} (${panLabel}) cleaned and uploaded proof photo (${proofPhotoUrl}). AI verdict: ${ai.aiStatus} (${ai.dirtPercentage}% dirt).`,
        notificationType: 'ALERT',
        relatedModule: 'PanPipeInspections',
        relatedRecordId: proofInspection.InspectionId,
      });
    }

    res.json({
      success: true,
      data: {
        cleanedRecord: upd.recordset[0],
        proofInspection,
      },
      message: ai.aiStatus === 'CLEAN'
        ? `Pipe marked cleaned and AI verified CLEAN proof photo (${ai.cleanPercentage}% clear). Manager & MD notified.`
        : `Cleaned proof photo uploaded, but AI still detected DIRT (${ai.dirtPercentage}%). Please clean thoroughly and upload a cleaner photo.`,
    });
  } catch (err) {
    try { await transaction.rollback(); } catch (_) {}
    next(err);
  }
};
