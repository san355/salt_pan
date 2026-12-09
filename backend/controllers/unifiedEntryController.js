const crypto = require('crypto');
const { executeQuery, withTransaction, sql } = require('../config/db');
const ApiError = require('../utils/apiError');
const { createReservoirReadingRecord, createCrystallizerReadingRecord } = require('./monitoringController');
const { createRakingRecord } = require('./rakingController');
const { triggerAlert, getOperationalRules } = require('../services/alertService');
const { logAudit } = require('../utils/auditLogger');

/**
 * Unified Supervisor Field Entry:
 * Captures Monitoring (Reservoir or Crystallizer), optional Vertical/Horizontal Raking,
 * and optional Harvest Confirmation in ONE transactional submission.
 * Evaluates all configured reference rules & automatically flags/alerts MD & Manager on deviations.
 */
async function submitUnifiedFieldEntry(req, res, next) {
  try {
    const b = req.body;
    const panId = parseInt(b.panId, 10);
    if (!panId) throw new ApiError(400, 'Pan selection is required');

    const unifiedId = `UNI-${Date.now()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

    const result = await withTransaction(async (tx, s) => {
      const panRes = await new s.Request(tx)
        .input('PanId', s.Int, panId)
        .query(`SELECT * FROM dbo.Pans WHERE PanId = @PanId AND IsActive = 1`);
      const pan = panRes.recordset[0];
      if (!pan) throw new ApiError(404, 'Selected pan not found');

      const rules = await getOperationalRules(tx);
      const entryDate = b.entryDate || new Date().toISOString().slice(0, 10);
      const readingTime = b.readingTime || '08:00';

      let monitoringRecord = null;
      if (pan.PanCategory === 'RESERVOIR') {
        monitoringRecord = await createReservoirReadingRecord(tx, {
          panId,
          readingDate: entryDate,
          readingTime,
          waterLevelCm: b.waterLevelCm,
          brineDensityBe: b.brineDensityBe,
          temperatureC: b.temperatureC,
          waterCondition: b.waterCondition || 'CLEAR',
          colour: b.colour || null,
          impurities: b.impurities || null,
          leakageObserved: Boolean(b.leakageObserved),
          leakageDetails: b.leakageDetails || null,
          inletCondition: b.inletCondition || 'NORMAL',
          outletCondition: b.outletCondition || 'NORMAL',
          photoUrl: b.photoUrl || null,
          remarks: b.remarks || null,
        }, req.user, req.clientIp, unifiedId);
      } else {
        monitoringRecord = await createCrystallizerReadingRecord(tx, {
          panId,
          readingDate: entryDate,
          readingTime,
          brineFillingDate: b.brineFillingDate || null,
          brineDensityBe: b.brineDensityBe,
          waterDepthCm: b.waterDepthCm ?? b.waterLevelCm,
          waterLevelCm: b.waterLevelCm,
          temperatureC: b.temperatureC,
          crystalFormation: b.crystalFormation || 'GOOD',
          saltBedThicknessCm: b.saltBedThicknessCm ?? 0,
          saltQuality: b.saltQuality || 'Grade-A',
          impurities: b.impurities || null,
          rakingStatus: b.includeRaking ? (Number(b.completedLines) >= Number(b.totalLines || 1) ? 'COMPLETED' : 'IN_PROGRESS') : (b.rakingStatus || 'PENDING'),
          harvestingStatus: b.confirmHarvest ? 'IN_PROGRESS' : (b.harvestingStatus || 'NOT_READY'),
          photoUrl: b.photoUrl || null,
          remarks: b.remarks || null,
        }, req.user, req.clientIp, unifiedId);
      }

      // Check high temperature rule across all pans
      if (b.temperatureC !== undefined && b.temperatureC !== null && Number(b.temperatureC) > rules.tempMaxC) {
        await triggerAlert({
          transaction: tx,
          alertKey: `TEMP_HIGH_${pan.PanId}_${entryDate}`,
          alertType: 'ABNORMAL_DENSITY',
          severity: 'MEDIUM',
          siteId: pan.SiteId,
          areaId: pan.AreaId,
          panId: pan.PanId,
          title: `High Brine Temperature (${pan.PanCode})`,
          message: `${pan.PanCode} recorded ${b.temperatureC}°C exceeding threshold ${rules.tempMaxC}°C.`,
          sourceModule: 'UnifiedFieldEntry',
          sourceRecordId: monitoringRecord.ReadingId,
        });
      }

      let rakingRecord = null;
      if (b.includeRaking) {
        rakingRecord = await createRakingRecord(tx, {
          panId,
          rakingDate: entryDate,
          direction: b.rakingDirection || 'VERTICAL',
          passesCount: b.passesCount || 1,
          completedLines: b.completedLines || 0,
          totalLines: b.totalLines || (b.rakingDirection === 'HORIZONTAL' ? pan.HorizontalLines : pan.VerticalLines),
          workerCount: b.workerCount || 1,
          startTime: b.startTime || null,
          endTime: b.endTime || null,
          conditionStatus: b.rakingCondition || 'GOOD',
          remarks: b.rakingRemarks || b.remarks || null,
        }, req.user, req.clientIp, unifiedId);
      }

      let harvestRecord = null;
      if (b.confirmHarvest && Number(b.harvestQuantityMT || 0) > 0) {
        // Find active cycle or create one
        let cycRes = await new s.Request(tx)
          .input('PanId', s.Int, panId)
          .query(`SELECT TOP 1 * FROM dbo.PanProductionCycles WHERE PanId = @PanId AND CycleStatus <> 'COMPLETED' ORDER BY CycleId DESC`);
        let cycleId = cycRes.recordset[0]?.CycleId;
        if (!cycleId) {
          const seqRes = await new s.Request(tx).input('PanId', s.Int, panId).query(`SELECT ISNULL(MAX(CycleNumber),0)+1 AS N FROM dbo.PanProductionCycles WHERE PanId=@PanId`);
          const cIns = await new s.Request(tx)
            .input('PanId', s.Int, panId)
            .input('Num', s.Int, seqRes.recordset[0].N)
            .input('HDate', s.Date, entryDate)
            .input('UserId', s.Int, req.user.userId)
            .query(`
              INSERT INTO dbo.PanProductionCycles (PanId, CycleNumber, FirstFillingDate, HarvestStartDate, CycleStatus, SupervisorConfirmedHarvest, ConfirmedBy, ConfirmedAt, CreatedBy)
              OUTPUT INSERTED.CycleId
              VALUES (@PanId, @Num, @HDate, @HDate, 'HARVESTING', 1, @UserId, SYSUTCDATETIME(), @UserId)
            `);
          cycleId = cIns.recordset[0].CycleId;
        } else {
          await new s.Request(tx)
            .input('CycleId', s.Int, cycleId)
            .input('UserId', s.Int, req.user.userId)
            .input('HDate', s.Date, entryDate)
            .query(`
              UPDATE dbo.PanProductionCycles
              SET SupervisorConfirmedHarvest = 1, ConfirmedBy = @UserId, ConfirmedAt = SYSUTCDATETIME(),
                  HarvestStartDate = ISNULL(HarvestStartDate, @HDate), CycleStatus = 'HARVESTING', UpdatedAt = SYSUTCDATETIME()
              WHERE CycleId = @CycleId
            `);
        }

        const hIns = await new s.Request(tx)
          .input('CycleId', s.Int, cycleId)
          .input('PanId', s.Int, panId)
          .input('HDate', s.Date, entryDate)
          .input('Qty', s.Decimal(14, 3), Number(b.harvestQuantityMT))
          .input('Grade', s.NVarChar(50), b.saltQuality || 'Grade-A')
          .input('UserId', s.Int, req.user.userId)
          .input('Photo', s.NVarChar(300), b.photoUrl || null)
          .input('Remarks', s.NVarChar(400), b.remarks || null)
          .query(`
            INSERT INTO dbo.PanHarvestRecords (CycleId, PanId, HarvestDate, QuantityMT, QualityGrade, SupervisorConfirmed, ConfirmedBy, ConfirmedAt, PhotoUrl, Remarks, CreatedBy)
            OUTPUT INSERTED.*
            VALUES (@CycleId, @PanId, @HDate, @Qty, @Grade, 1, @UserId, SYSUTCDATETIME(), @Photo, @Remarks, @UserId)
          `);
        harvestRecord = hIns.recordset[0];
      }

      await logAudit({
        transaction: tx,
        userId: req.user.userId,
        username: req.user.username,
        action: 'UNIFIED_SUBMIT',
        module: 'UnifiedFieldEntry',
        recordId: unifiedId,
        newValue: { panCode: pan.PanCode, entryDate, densityStatus: monitoringRecord?.DensityStatus, rakingId: rakingRecord?.RakingId, harvestId: harvestRecord?.HarvestId },
        ipAddress: req.clientIp,
      });

      return {
        unifiedId,
        pan,
        monitoringRecord,
        rakingRecord,
        harvestRecord,
        deviationDetected: monitoringRecord?.DensityStatus !== 'NORMAL' || Boolean(monitoringRecord?.LevelAlertFlag) || Boolean(monitoringRecord?.LeakageObserved),
      };
    });

    res.status(201).json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
}

async function listUnifiedEntries(req, res, next) {
  try {
    const siteId = req.query.siteId ? parseInt(req.query.siteId, 10) : null;
    const areaId = req.query.areaId ? parseInt(req.query.areaId, 10) : null;
    const panId = req.query.panId ? parseInt(req.query.panId, 10) : null;
    const supId = req.user.role === 'SUPERVISOR' ? req.user.userId : null;

    const rules = await getOperationalRules();

    const r = await executeQuery(
      `SELECT 'RESERVOIR' AS MonitoringType, rr.ReadingId, rr.PanId, p.PanCode, p.PanName, st.SiteCode, st.SiteName, a.AreaName,
              rr.ReadingDate, rr.ReadingTime, rr.WaterLevelCm, rr.BrineDensityBe, rr.TemperatureC,
              rr.DensityStatus, rr.LevelAlertFlag, rr.LeakageObserved AS HasCriticalIssue,
              rr.ApprovalStatus, rr.UnifiedSubmissionId, rr.Remarks, u.FullName AS RecordedByName,
              rk.Direction AS RakingDirection, rk.CompletionPct AS RakingPct
       FROM dbo.ReservoirReadings rr
       INNER JOIN dbo.Pans p ON p.PanId = rr.PanId
       INNER JOIN dbo.Sites st ON st.SiteId = rr.SiteId
       INNER JOIN dbo.Areas a ON a.AreaId = rr.AreaId
       INNER JOIN dbo.Users u ON u.UserId = rr.RecordedBy
       LEFT JOIN dbo.PanRakingEntries rk ON rk.UnifiedSubmissionId IS NOT NULL AND rk.UnifiedSubmissionId = rr.UnifiedSubmissionId
       WHERE (@SiteId IS NULL OR rr.SiteId = @SiteId)
         AND (@AreaId IS NULL OR rr.AreaId = @AreaId)
         AND (@PanId IS NULL OR rr.PanId = @PanId)
         AND (@SupId IS NULL OR rr.RecordedBy = @SupId)

       UNION ALL

       SELECT 'CRYSTALLIZER' AS MonitoringType, cr.ReadingId, cr.PanId, p.PanCode, p.PanName, st.SiteCode, st.SiteName, a.AreaName,
              cr.ReadingDate, cr.ReadingTime, cr.WaterLevelCm, cr.BrineDensityBe, cr.TemperatureC,
              cr.DensityStatus, cr.LevelAlertFlag,
              CASE WHEN cr.CrystalFormation IN ('POOR','WEAK','DISSOLVING','NONE') THEN 1 ELSE 0 END AS HasCriticalIssue,
              cr.ApprovalStatus, cr.UnifiedSubmissionId, cr.Remarks, u.FullName AS RecordedByName,
              rk.Direction AS RakingDirection, rk.CompletionPct AS RakingPct
       FROM dbo.CrystallizerReadings cr
       INNER JOIN dbo.Pans p ON p.PanId = cr.PanId
       INNER JOIN dbo.Sites st ON st.SiteId = cr.SiteId
       INNER JOIN dbo.Areas a ON a.AreaId = cr.AreaId
       INNER JOIN dbo.Users u ON u.UserId = cr.RecordedBy
       LEFT JOIN dbo.PanRakingEntries rk ON rk.UnifiedSubmissionId IS NOT NULL AND rk.UnifiedSubmissionId = cr.UnifiedSubmissionId
       WHERE (@SiteId IS NULL OR cr.SiteId = @SiteId)
         AND (@AreaId IS NULL OR cr.AreaId = @AreaId)
         AND (@PanId IS NULL OR cr.PanId = @PanId)
         AND (@SupId IS NULL OR cr.RecordedBy = @SupId)
       ORDER BY ReadingDate DESC, ReadingTime DESC`,
      [
        { name: 'SiteId', type: sql.Int, value: siteId },
        { name: 'AreaId', type: sql.Int, value: areaId },
        { name: 'PanId', type: sql.Int, value: panId },
        { name: 'SupId', type: sql.Int, value: supId },
      ]
    );

    res.json({ success: true, data: { rules, entries: r.recordset } });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  submitUnifiedFieldEntry,
  listUnifiedEntries,
};
