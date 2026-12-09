const { executeQuery, withTransaction, sql } = require('../config/db');
const ApiError = require('../utils/apiError');
const { logAudit } = require('../utils/auditLogger');
const { triggerAlert, getOperationalRules } = require('../services/alertService');

function classifyDensity(val, min, max) {
  const n = Number(val);
  if (n < min) return 'BELOW_REFERENCE';
  if (n > max) return 'ABOVE_REFERENCE';
  return 'NORMAL';
}

/**
 * Area-wise separate per-pan live readings view:
 * When choosing a Site and/or Area, returns EVERY pan in that scope with its own separate entries.
 */
async function getAreaPanMonitoringOverview(req, res, next) {
  try {
    const siteId = req.query.siteId ? parseInt(req.query.siteId, 10) : null;
    const areaId = req.query.areaId ? parseInt(req.query.areaId, 10) : null;
    const date = req.query.date || new Date().toISOString().slice(0, 10);
    const supId = req.user.role === 'SUPERVISOR' ? req.user.userId : null;

    const rules = await getOperationalRules();

    const pansRes = await executeQuery(
      `SELECT p.*, st.SiteCode, st.SiteName, a.AreaCode, a.AreaName, a.AreaType, u.FullName AS SupervisorName
       FROM dbo.Pans p
       INNER JOIN dbo.Sites st ON st.SiteId = p.SiteId
       INNER JOIN dbo.Areas a ON a.AreaId = p.AreaId
       LEFT JOIN dbo.Users u ON u.UserId = p.SupervisorId
       WHERE p.IsActive = 1
         AND (@SiteId IS NULL OR p.SiteId = @SiteId)
         AND (@AreaId IS NULL OR p.AreaId = @AreaId)
         AND (@SupId IS NULL OR p.SupervisorId = @SupId OR p.SupervisorId IS NULL)
       ORDER BY st.SiteCode, a.AreaCode, p.PanCode`,
      [
        { name: 'SiteId', type: sql.Int, value: siteId },
        { name: 'AreaId', type: sql.Int, value: areaId },
        { name: 'SupId', type: sql.Int, value: supId },
      ]
    );

    const resReadings = await executeQuery(
      `SELECT rr.*, u.FullName AS RecordedByName
       FROM dbo.ReservoirReadings rr
       INNER JOIN dbo.Users u ON u.UserId = rr.RecordedBy
       WHERE rr.ReadingDate = @Date
         AND (@SiteId IS NULL OR rr.SiteId = @SiteId)
         AND (@AreaId IS NULL OR rr.AreaId = @AreaId)
       ORDER BY rr.ReadingTime DESC, rr.ReadingId DESC`,
      [
        { name: 'Date', type: sql.Date, value: date },
        { name: 'SiteId', type: sql.Int, value: siteId },
        { name: 'AreaId', type: sql.Int, value: areaId },
      ]
    );

    const crysReadings = await executeQuery(
      `SELECT cr.*, u.FullName AS RecordedByName
       FROM dbo.CrystallizerReadings cr
       INNER JOIN dbo.Users u ON u.UserId = cr.RecordedBy
       WHERE cr.ReadingDate = @Date
         AND (@SiteId IS NULL OR cr.SiteId = @SiteId)
         AND (@AreaId IS NULL OR cr.AreaId = @AreaId)
       ORDER BY cr.ReadingTime DESC, cr.ReadingId DESC`,
      [
        { name: 'Date', type: sql.Date, value: date },
        { name: 'SiteId', type: sql.Int, value: siteId },
        { name: 'AreaId', type: sql.Int, value: areaId },
      ]
    );

    const rakingRes = await executeQuery(
      `SELECT rk.*
       FROM dbo.PanRakingEntries rk
       WHERE rk.RakingDate = @Date
         AND (@SiteId IS NULL OR rk.SiteId = @SiteId)
         AND (@AreaId IS NULL OR rk.AreaId = @AreaId)
       ORDER BY rk.RakingId DESC`,
      [
        { name: 'Date', type: sql.Date, value: date },
        { name: 'SiteId', type: sql.Int, value: siteId },
        { name: 'AreaId', type: sql.Int, value: areaId },
      ]
    );

    // Attach separate entries per pan
    const pansWithEntries = pansRes.recordset.map((pan) => {
      const panResEntries = resReadings.recordset.filter((x) => x.PanId === pan.PanId);
      const panCrysEntries = crysReadings.recordset.filter((x) => x.PanId === pan.PanId);
      const panRaking = rakingRes.recordset.filter((x) => x.PanId === pan.PanId);
      const latestEntry = pan.PanCategory === 'RESERVOIR' ? (panResEntries[0] || null) : (panCrysEntries[0] || panResEntries[0] || null);
      return {
        ...pan,
        latestEntry,
        reservoirEntries: panResEntries,
        crystallizerEntries: panCrysEntries,
        rakingEntries: panRaking,
      };
    });

    res.json({
      success: true,
      data: {
        date,
        rules,
        pans: pansWithEntries,
      },
    });
  } catch (err) {
    next(err);
  }
}

async function listReservoirReadings(req, res, next) {
  try {
    const panId = req.query.panId ? parseInt(req.query.panId, 10) : null;
    const siteId = req.query.siteId ? parseInt(req.query.siteId, 10) : null;
    const areaId = req.query.areaId ? parseInt(req.query.areaId, 10) : null;
    const startDate = req.query.startDate || null;
    const endDate = req.query.endDate || null;

    const rules = await getOperationalRules();
    const r = await executeQuery(
      `SELECT rr.*, p.PanCode, p.PanName, st.SiteCode, st.SiteName, a.AreaName, u.FullName AS RecordedByName, rv.FullName AS ReviewedByName
       FROM dbo.ReservoirReadings rr
       INNER JOIN dbo.Pans p ON p.PanId = rr.PanId
       INNER JOIN dbo.Sites st ON st.SiteId = rr.SiteId
       INNER JOIN dbo.Areas a ON a.AreaId = rr.AreaId
       INNER JOIN dbo.Users u ON u.UserId = rr.RecordedBy
       LEFT JOIN dbo.Users rv ON rv.UserId = rr.ReviewedBy
       WHERE (@PanId IS NULL OR rr.PanId = @PanId)
         AND (@SiteId IS NULL OR rr.SiteId = @SiteId)
         AND (@AreaId IS NULL OR rr.AreaId = @AreaId)
         AND (@StartDate IS NULL OR rr.ReadingDate >= @StartDate)
         AND (@EndDate IS NULL OR rr.ReadingDate <= @EndDate)
       ORDER BY rr.ReadingDate DESC, rr.ReadingTime DESC, rr.ReadingId DESC`,
      [
        { name: 'PanId', type: sql.Int, value: panId },
        { name: 'SiteId', type: sql.Int, value: siteId },
        { name: 'AreaId', type: sql.Int, value: areaId },
        { name: 'StartDate', type: sql.Date, value: startDate },
        { name: 'EndDate', type: sql.Date, value: endDate },
      ]
    );
    res.json({ success: true, data: { rules, rows: r.recordset } });
  } catch (err) {
    next(err);
  }
}

async function createReservoirReadingRecord(tx, b, user, clientIp, unifiedId = null) {
  const rules = await getOperationalRules(tx);
  const panRes = await new sql.Request(tx)
    .input('PanId', sql.Int, b.panId)
    .query(`SELECT PanId, PanCode, PanName, SiteId, AreaId FROM dbo.Pans WHERE PanId = @PanId AND IsActive = 1`);
  const pan = panRes.recordset[0];
  if (!pan) throw new ApiError(404, 'Reservoir pan not found');

  const density = Number(b.brineDensityBe);
  const waterLevel = Number(b.waterLevelCm);
  const densityStatus = classifyDensity(density, rules.reservoirDensityMin, rules.reservoirDensityMax);
  const levelAlert = waterLevel < rules.reservoirWaterMin || waterLevel > rules.reservoirWaterMax ? 1 : 0;
  const timeStr = (b.readingTime || '08:00').length === 5 ? `${b.readingTime || '08:00'}:00` : b.readingTime;

  const ins = await new sql.Request(tx)
    .input('PanId', sql.Int, pan.PanId)
    .input('SiteId', sql.Int, pan.SiteId)
    .input('AreaId', sql.Int, pan.AreaId)
    .input('ReadingDate', sql.Date, b.readingDate)
    .input('ReadingTime', sql.VarChar(10), timeStr)
    .input('WaterLevelCm', sql.Decimal(10, 2), waterLevel)
    .input('BrineDensityBe', sql.Decimal(6, 2), density)
    .input('TemperatureC', sql.Decimal(5, 2), b.temperatureC ?? null)
    .input('WaterCondition', sql.NVarChar(60), b.waterCondition || 'CLEAR')
    .input('Colour', sql.NVarChar(60), b.colour || null)
    .input('Impurities', sql.NVarChar(200), b.impurities || null)
    .input('LeakageObserved', sql.Bit, b.leakageObserved ? 1 : 0)
    .input('LeakageDetails', sql.NVarChar(300), b.leakageDetails || null)
    .input('InletCondition', sql.NVarChar(80), b.inletCondition || 'NORMAL')
    .input('OutletCondition', sql.NVarChar(80), b.outletCondition || 'NORMAL')
    .input('DensityStatus', sql.NVarChar(25), densityStatus)
    .input('LevelAlertFlag', sql.Bit, levelAlert)
    .input('PhotoUrl', sql.NVarChar(300), b.photoUrl || null)
    .input('Remarks', sql.NVarChar(500), b.remarks || null)
    .input('RecordedBy', sql.Int, user.userId)
    .input('ApprovalStatus', sql.NVarChar(25), (densityStatus !== 'NORMAL' || levelAlert || b.leakageObserved) ? 'FLAGGED' : 'SUBMITTED')
    .input('UnifiedId', sql.NVarChar(60), unifiedId)
    .query(`
      INSERT INTO dbo.ReservoirReadings
        (PanId, SiteId, AreaId, ReadingDate, ReadingTime, WaterLevelCm, BrineDensityBe, TemperatureC, WaterCondition, Colour,
         Impurities, LeakageObserved, LeakageDetails, InletCondition, OutletCondition, DensityStatus, LevelAlertFlag, PhotoUrl,
         Remarks, RecordedBy, ApprovalStatus, UnifiedSubmissionId)
      OUTPUT INSERTED.*
      VALUES
        (@PanId, @SiteId, @AreaId, @ReadingDate, CAST(@ReadingTime AS TIME(0)), @WaterLevelCm, @BrineDensityBe, @TemperatureC, @WaterCondition, @Colour,
         @Impurities, @LeakageObserved, @LeakageDetails, @InletCondition, @OutletCondition, @DensityStatus, @LevelAlertFlag, @PhotoUrl,
         @Remarks, @RecordedBy, @ApprovalStatus, @UnifiedId)
    `);
  const record = ins.recordset[0];

  // Trigger alerts to MD & Manager if reading differs from reference rules
  if (densityStatus !== 'NORMAL') {
    await triggerAlert({
      transaction: tx,
      alertKey: `RES_DENSITY_${pan.PanId}_${b.readingDate}`,
      alertType: 'ABNORMAL_DENSITY',
      severity: 'HIGH',
      siteId: pan.SiteId,
      areaId: pan.AreaId,
      panId: pan.PanId,
      title: `Reservoir Density Outside Reference (${pan.PanCode})`,
      message: `${pan.PanCode} (${pan.PanName}) recorded ${density}°Bé (${densityStatus}) vs reference ${rules.reservoirDensityMin}–${rules.reservoirDensityMax}°Bé.`,
      sourceModule: 'ReservoirReadings',
      sourceRecordId: record.ReadingId,
    });
  }
  if (levelAlert) {
    await triggerAlert({
      transaction: tx,
      alertKey: `RES_LEVEL_${pan.PanId}_${b.readingDate}`,
      alertType: 'WATER_LEVEL_ALERT',
      severity: 'HIGH',
      siteId: pan.SiteId,
      areaId: pan.AreaId,
      panId: pan.PanId,
      title: `Reservoir Water Level Alert (${pan.PanCode})`,
      message: `${pan.PanCode} water level ${waterLevel} cm outside configured range (${rules.reservoirWaterMin}–${rules.reservoirWaterMax} cm).`,
      sourceModule: 'ReservoirReadings',
      sourceRecordId: record.ReadingId,
    });
  }
  if (b.leakageObserved) {
    await triggerAlert({
      transaction: tx,
      alertKey: `RES_LEAK_${pan.PanId}_${b.readingDate}`,
      alertType: 'LEAKAGE_CONTAMINATION',
      severity: 'CRITICAL',
      siteId: pan.SiteId,
      areaId: pan.AreaId,
      panId: pan.PanId,
      title: `Reservoir Leakage / Contamination (${pan.PanCode})`,
      message: `Leakage reported at ${pan.PanCode}: ${b.leakageDetails || b.remarks || 'Immediate inspection required.'}`,
      sourceModule: 'ReservoirReadings',
      sourceRecordId: record.ReadingId,
    });
  }

  await logAudit({ transaction: tx, userId: user.userId, username: user.username, action: 'CREATE', module: 'ReservoirReadings', recordId: record.ReadingId, newValue: record, ipAddress: clientIp });
  return record;
}

async function createReservoirReading(req, res, next) {
  try {
    const created = await withTransaction((tx) => createReservoirReadingRecord(tx, req.body, req.user, req.clientIp));
    res.status(201).json({ success: true, data: created });
  } catch (err) {
    next(err);
  }
}

async function listCrystallizerReadings(req, res, next) {
  try {
    const panId = req.query.panId ? parseInt(req.query.panId, 10) : null;
    const siteId = req.query.siteId ? parseInt(req.query.siteId, 10) : null;
    const areaId = req.query.areaId ? parseInt(req.query.areaId, 10) : null;
    const startDate = req.query.startDate || null;
    const endDate = req.query.endDate || null;

    const rules = await getOperationalRules();
    const r = await executeQuery(
      `SELECT cr.*, p.PanCode, p.PanName, st.SiteCode, st.SiteName, a.AreaName, u.FullName AS RecordedByName, rv.FullName AS ReviewedByName
       FROM dbo.CrystallizerReadings cr
       INNER JOIN dbo.Pans p ON p.PanId = cr.PanId
       INNER JOIN dbo.Sites st ON st.SiteId = cr.SiteId
       INNER JOIN dbo.Areas a ON a.AreaId = cr.AreaId
       INNER JOIN dbo.Users u ON u.UserId = cr.RecordedBy
       LEFT JOIN dbo.Users rv ON rv.UserId = cr.ReviewedBy
       WHERE (@PanId IS NULL OR cr.PanId = @PanId)
         AND (@SiteId IS NULL OR cr.SiteId = @SiteId)
         AND (@AreaId IS NULL OR cr.AreaId = @AreaId)
         AND (@StartDate IS NULL OR cr.ReadingDate >= @StartDate)
         AND (@EndDate IS NULL OR cr.ReadingDate <= @EndDate)
       ORDER BY cr.ReadingDate DESC, cr.ReadingTime DESC, cr.ReadingId DESC`,
      [
        { name: 'PanId', type: sql.Int, value: panId },
        { name: 'SiteId', type: sql.Int, value: siteId },
        { name: 'AreaId', type: sql.Int, value: areaId },
        { name: 'StartDate', type: sql.Date, value: startDate },
        { name: 'EndDate', type: sql.Date, value: endDate },
      ]
    );
    res.json({ success: true, data: { rules, rows: r.recordset } });
  } catch (err) {
    next(err);
  }
}

async function createCrystallizerReadingRecord(tx, b, user, clientIp, unifiedId = null) {
  const rules = await getOperationalRules(tx);
  const panRes = await new sql.Request(tx)
    .input('PanId', sql.Int, b.panId)
    .query(`SELECT PanId, PanCode, PanName, SiteId, AreaId FROM dbo.Pans WHERE PanId = @PanId AND IsActive = 1`);
  const pan = panRes.recordset[0];
  if (!pan) throw new ApiError(404, 'Crystallizer pan not found');

  const density = Number(b.brineDensityBe);
  const waterLevel = Number(b.waterLevelCm);
  const waterDepth = Number(b.waterDepthCm ?? waterLevel);
  const densityStatus = classifyDensity(density, rules.crystallizerDensityMin, rules.crystallizerDensityMax);
  const levelAlert = waterLevel < rules.crystallizerWaterMin || waterLevel > rules.crystallizerWaterMax ? 1 : 0;
  const timeStr = (b.readingTime || '08:00').length === 5 ? `${b.readingTime || '08:00'}:00` : b.readingTime;
  const crystalPoor = ['POOR', 'WEAK', 'DISSOLVING', 'NONE'].includes(String(b.crystalFormation || '').toUpperCase());

  const ins = await new sql.Request(tx)
    .input('PanId', sql.Int, pan.PanId)
    .input('SiteId', sql.Int, pan.SiteId)
    .input('AreaId', sql.Int, pan.AreaId)
    .input('ReadingDate', sql.Date, b.readingDate)
    .input('ReadingTime', sql.VarChar(10), timeStr)
    .input('BrineFillingDate', sql.Date, b.brineFillingDate || null)
    .input('BrineDensityBe', sql.Decimal(6, 2), density)
    .input('WaterDepthCm', sql.Decimal(10, 2), waterDepth)
    .input('WaterLevelCm', sql.Decimal(10, 2), waterLevel)
    .input('TemperatureC', sql.Decimal(5, 2), b.temperatureC ?? null)
    .input('CrystalFormation', sql.NVarChar(80), b.crystalFormation || 'GOOD')
    .input('SaltBedThicknessCm', sql.Decimal(6, 2), Number(b.saltBedThicknessCm || 0))
    .input('SaltQuality', sql.NVarChar(60), b.saltQuality || null)
    .input('Impurities', sql.NVarChar(200), b.impurities || null)
    .input('RakingStatus', sql.NVarChar(30), b.rakingStatus || 'PENDING')
    .input('HarvestingStatus', sql.NVarChar(30), b.harvestingStatus || 'NOT_READY')
    .input('DensityStatus', sql.NVarChar(25), densityStatus)
    .input('LevelAlertFlag', sql.Bit, levelAlert)
    .input('PhotoUrl', sql.NVarChar(300), b.photoUrl || null)
    .input('Remarks', sql.NVarChar(500), b.remarks || null)
    .input('RecordedBy', sql.Int, user.userId)
    .input('ApprovalStatus', sql.NVarChar(25), (densityStatus !== 'NORMAL' || levelAlert || crystalPoor) ? 'FLAGGED' : 'SUBMITTED')
    .input('UnifiedId', sql.NVarChar(60), unifiedId)
    .query(`
      INSERT INTO dbo.CrystallizerReadings
        (PanId, SiteId, AreaId, ReadingDate, ReadingTime, BrineFillingDate, BrineDensityBe, WaterDepthCm, WaterLevelCm, TemperatureC,
         CrystalFormation, SaltBedThicknessCm, SaltQuality, Impurities, RakingStatus, HarvestingStatus, DensityStatus, LevelAlertFlag,
         PhotoUrl, Remarks, RecordedBy, ApprovalStatus, UnifiedSubmissionId)
      OUTPUT INSERTED.*
      VALUES
        (@PanId, @SiteId, @AreaId, @ReadingDate, CAST(@ReadingTime AS TIME(0)), @BrineFillingDate, @BrineDensityBe, @WaterDepthCm, @WaterLevelCm, @TemperatureC,
         @CrystalFormation, @SaltBedThicknessCm, @SaltQuality, @Impurities, @RakingStatus, @HarvestingStatus, @DensityStatus, @LevelAlertFlag,
         @PhotoUrl, @Remarks, @RecordedBy, @ApprovalStatus, @UnifiedId)
    `);
  const record = ins.recordset[0];

  if (densityStatus !== 'NORMAL') {
    await triggerAlert({
      transaction: tx,
      alertKey: `CRYS_DENSITY_${pan.PanId}_${b.readingDate}`,
      alertType: 'ABNORMAL_DENSITY',
      severity: 'HIGH',
      siteId: pan.SiteId,
      areaId: pan.AreaId,
      panId: pan.PanId,
      title: `Crystallizer Density Deviation (${pan.PanCode})`,
      message: `${pan.PanCode} recorded ${density}°Bé (${densityStatus}) vs reference ${rules.crystallizerDensityMin}–${rules.crystallizerDensityMax}°Bé.`,
      sourceModule: 'CrystallizerReadings',
      sourceRecordId: record.ReadingId,
    });
  }
  if (levelAlert) {
    await triggerAlert({
      transaction: tx,
      alertKey: `CRYS_LEVEL_${pan.PanId}_${b.readingDate}`,
      alertType: 'WATER_LEVEL_ALERT',
      severity: 'MEDIUM',
      siteId: pan.SiteId,
      areaId: pan.AreaId,
      panId: pan.PanId,
      title: `Crystallizer Water Level Alert (${pan.PanCode})`,
      message: `${pan.PanCode} brine level ${waterLevel} cm outside range ${rules.crystallizerWaterMin}–${rules.crystallizerWaterMax} cm.`,
      sourceModule: 'CrystallizerReadings',
      sourceRecordId: record.ReadingId,
    });
  }
  if (crystalPoor) {
    await triggerAlert({
      transaction: tx,
      alertKey: `CRYS_POOR_${pan.PanId}_${b.readingDate}`,
      alertType: 'POOR_CRYSTAL_FORMATION',
      severity: 'HIGH',
      siteId: pan.SiteId,
      areaId: pan.AreaId,
      panId: pan.PanId,
      title: `Poor Crystal Formation (${pan.PanCode})`,
      message: `${pan.PanCode} crystal formation reported as ${b.crystalFormation}. Check brine saturation and pan bed.`,
      sourceModule: 'CrystallizerReadings',
      sourceRecordId: record.ReadingId,
    });
  }

  await logAudit({ transaction: tx, userId: user.userId, username: user.username, action: 'CREATE', module: 'CrystallizerReadings', recordId: record.ReadingId, newValue: record, ipAddress: clientIp });
  return record;
}

async function createCrystallizerReading(req, res, next) {
  try {
    const created = await withTransaction((tx) => createCrystallizerReadingRecord(tx, req.body, req.user, req.clientIp));
    res.status(201).json({ success: true, data: created });
  } catch (err) {
    next(err);
  }
}

async function reviewMonitoringReading(req, res, next) {
  try {
    const { type, id } = req.params; // type: 'reservoir' | 'crystallizer'
    const table = type === 'reservoir' ? 'ReservoirReadings' : 'CrystallizerReadings';
    const status = req.body.status || 'APPROVED';
    await executeQuery(
      `UPDATE dbo.${table} SET ApprovalStatus = @Status, ReviewedBy = @UserId, ReviewedAt = SYSUTCDATETIME() WHERE ReadingId = @Id`,
      [
        { name: 'Status', type: sql.NVarChar(25), value: status },
        { name: 'UserId', type: sql.Int, value: req.user.userId },
        { name: 'Id', type: sql.BigInt, value: parseInt(id, 10) },
      ]
    );
    res.json({ success: true, message: 'Reading reviewed' });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  getAreaPanMonitoringOverview,
  listReservoirReadings,
  createReservoirReading,
  createReservoirReadingRecord,
  listCrystallizerReadings,
  createCrystallizerReading,
  createCrystallizerReadingRecord,
  reviewMonitoringReading,
};
