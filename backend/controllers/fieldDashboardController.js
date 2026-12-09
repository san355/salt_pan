const { executeQuery, sql } = require('../config/db');
const { getOperationalRules } = require('../services/alertService');
const { getIsoWeekKey } = require('./auditController');
const { round } = require('../utils/calculations');

/**
 * Consolidated Field Operations, Audit, Alert, Raking & Production Dashboard
 * tailored by role (MD, MANAGER, SUPERVISOR, ADMIN) and filters.
 */
async function getFieldOperationsDashboard(req, res, next) {
  try {
    const today = new Date().toISOString().slice(0, 10);
    const monthStart = `${today.slice(0, 8)}01`;
    const startDate = req.query.startDate || monthStart;
    const endDate = req.query.endDate || today;
    const siteId = req.query.siteId ? parseInt(req.query.siteId, 10) : null;
    const areaId = req.query.areaId ? parseInt(req.query.areaId, 10) : null;
    const panId = req.query.panId ? parseInt(req.query.panId, 10) : null;
    const status = req.query.status || null;
    const supId = req.user.role === 'SUPERVISOR'
      ? req.user.userId
      : (req.query.supervisorId ? parseInt(req.query.supervisorId, 10) : null);

    const weekKey = getIsoWeekKey();
    const rules = await getOperationalRules();

    const params = [
      { name: 'StartDate', type: sql.Date, value: startDate },
      { name: 'EndDate', type: sql.Date, value: endDate },
      { name: 'Today', type: sql.Date, value: today },
      { name: 'WeekKey', type: sql.NVarChar(15), value: weekKey },
      { name: 'SiteId', type: sql.Int, value: siteId },
      { name: 'AreaId', type: sql.Int, value: areaId },
      { name: 'PanId', type: sql.Int, value: panId },
      { name: 'SupId', type: sql.Int, value: supId },
      { name: 'Status', type: sql.NVarChar(30), value: status },
    ];

    const summaryRes = await executeQuery(
      `SELECT
        (SELECT COUNT(*) FROM dbo.Sites WHERE IsActive = 1 AND (@SiteId IS NULL OR SiteId = @SiteId)) AS TotalSites,
        (SELECT ISNULL(SUM(TotalAreaAcres), 0) FROM dbo.Sites WHERE IsActive = 1 AND (@SiteId IS NULL OR SiteId = @SiteId)) AS TotalSiteAcres,
        (SELECT COUNT(*) FROM dbo.Areas WHERE IsActive = 1 AND (@SiteId IS NULL OR SiteId = @SiteId)) AS TotalAreas,
        (SELECT COUNT(*) FROM dbo.Pans WHERE IsActive = 1 AND OperationalStatus = 'ACTIVE' AND (@SiteId IS NULL OR SiteId = @SiteId) AND (@AreaId IS NULL OR AreaId = @AreaId) AND (@SupId IS NULL OR SupervisorId = @SupId)) AS ActivePans,
        (SELECT COUNT(*) FROM dbo.AuditAssignments WHERE WeekKey = @WeekKey AND (@SiteId IS NULL OR SiteId = @SiteId)) AS WeeklyAuditsTotal,
        (SELECT COUNT(*) FROM dbo.AuditAssignments WHERE WeekKey = @WeekKey AND Status IN ('SUBMITTED','REVIEWED') AND (@SiteId IS NULL OR SiteId = @SiteId)) AS WeeklyAuditsCompleted,
        (SELECT COUNT(*) FROM dbo.AuditAssignments WHERE Status IN ('PENDING','IN_PROGRESS') AND (@SiteId IS NULL OR SiteId = @SiteId) AND (@SupId IS NULL OR AssignedSupervisorId = @SupId)) AS PendingAudits,
        (SELECT COUNT(*) FROM dbo.AuditAssignments WHERE Status = 'OVERDUE' AND (@SiteId IS NULL OR SiteId = @SiteId) AND (@SupId IS NULL OR AssignedSupervisorId = @SupId)) AS OverdueAudits,
        (SELECT COUNT(*) FROM dbo.Issues WHERE Status NOT IN ('VERIFIED','CLOSED') AND (@SiteId IS NULL OR SiteId = @SiteId)) AS OpenIssues,
        (SELECT COUNT(*) FROM dbo.AlertEvents WHERE DeliveryStatus <> 'ACKNOWLEDGED' AND Severity IN ('HIGH','CRITICAL') AND (@SiteId IS NULL OR SiteId = @SiteId)) AS CriticalAlerts,
        (SELECT ISNULL(SUM(QuantityMT), 0) FROM dbo.PanHarvestRecords h INNER JOIN dbo.Pans p ON p.PanId = h.PanId WHERE h.HarvestDate BETWEEN @StartDate AND @EndDate AND (@SiteId IS NULL OR p.SiteId = @SiteId)) AS PeriodHarvestMT,
        (SELECT COUNT(*) FROM dbo.ReservoirReadings WHERE ReadingDate = @Today AND DensityStatus <> 'NORMAL' AND (@SiteId IS NULL OR SiteId = @SiteId)) AS ReservoirDeviationsToday,
        (SELECT COUNT(*) FROM dbo.CrystallizerReadings WHERE ReadingDate = @Today AND DensityStatus <> 'NORMAL' AND (@SiteId IS NULL OR SiteId = @SiteId)) AS CrystallizerDeviationsToday`,
      params
    );

    const k = summaryRes.recordset[0];
    const auditCompletionPct = k.WeeklyAuditsTotal > 0
      ? round((k.WeeklyAuditsCompleted / k.WeeklyAuditsTotal) * 100, 1)
      : 0;

    // Deviation Alerts for MD & Manager (where credential/reference rules differ)
    const alertsRes = await executeQuery(
      `SELECT TOP 20 al.*, st.SiteCode, st.SiteName, p.PanCode, p.PanName
       FROM dbo.AlertEvents al
       LEFT JOIN dbo.Sites st ON st.SiteId = al.SiteId
       LEFT JOIN dbo.Pans p ON p.PanId = al.PanId
       WHERE (@SiteId IS NULL OR al.SiteId = @SiteId)
         AND (@PanId IS NULL OR al.PanId = @PanId)
         AND al.DeliveryStatus <> 'ACKNOWLEDGED'
       ORDER BY CASE al.Severity WHEN 'CRITICAL' THEN 1 WHEN 'HIGH' THEN 2 WHEN 'MEDIUM' THEN 3 ELSE 4 END, al.CreatedAt DESC`,
      params
    );

    // Pan-wise raking progress
    const rakingProgressRes = await executeQuery(
      `SELECT TOP 20 rk.*, p.PanCode, p.PanName, st.SiteCode
       FROM dbo.PanRakingEntries rk
       INNER JOIN dbo.Pans p ON p.PanId = rk.PanId
       INNER JOIN dbo.Sites st ON st.SiteId = rk.SiteId
       WHERE rk.RakingDate BETWEEN @StartDate AND @EndDate
         AND (@SiteId IS NULL OR rk.SiteId = @SiteId)
         AND (@PanId IS NULL OR rk.PanId = @PanId)
       ORDER BY rk.RakingDate DESC, rk.RakingId DESC`,
      params
    );

    // Supervisor performance
    const supPerfRes = await executeQuery(
      `SELECT u.UserId, u.FullName,
              (SELECT COUNT(*) FROM dbo.ReservoirReadings rr WHERE rr.RecordedBy = u.UserId AND rr.ReadingDate BETWEEN @StartDate AND @EndDate) +
              (SELECT COUNT(*) FROM dbo.CrystallizerReadings cr WHERE cr.RecordedBy = u.UserId AND cr.ReadingDate BETWEEN @StartDate AND @EndDate) AS ReadingsSubmitted,
              (SELECT COUNT(*) FROM dbo.PanRakingEntries rk WHERE rk.RecordedBy = u.UserId AND rk.RakingDate BETWEEN @StartDate AND @EndDate) AS RakingLogs,
              (SELECT COUNT(*) FROM dbo.AuditAssignments aa WHERE aa.AssignedSupervisorId = u.UserId AND aa.WeekKey = @WeekKey AND aa.Status IN ('SUBMITTED','REVIEWED')) AS AuditsCompletedThisWeek,
              (SELECT COUNT(*) FROM dbo.AuditAssignments aa WHERE aa.AssignedSupervisorId = u.UserId AND aa.WeekKey = @WeekKey) AS AuditsAssignedThisWeek
       FROM dbo.Users u
       INNER JOIN dbo.Roles r ON r.RoleId = u.RoleId
       WHERE r.RoleName = 'SUPERVISOR' AND u.IsActive = 1
       ORDER BY u.FullName`,
      params
    );

    // Reservoir & Crystallizer status lists (separate per pan)
    const reservoirStatusRes = await executeQuery(
      `SELECT p.PanId, p.PanCode, p.PanName, st.SiteCode,
              rr.ReadingDate, rr.WaterLevelCm, rr.BrineDensityBe, rr.TemperatureC, rr.DensityStatus, rr.LeakageObserved, rr.ApprovalStatus
       FROM dbo.Pans p
       INNER JOIN dbo.Sites st ON st.SiteId = p.SiteId
       OUTER APPLY (
         SELECT TOP 1 * FROM dbo.ReservoirReadings r1 WHERE r1.PanId = p.PanId ORDER BY r1.ReadingDate DESC, r1.ReadingId DESC
       ) rr
       WHERE p.IsActive = 1 AND p.PanCategory = 'RESERVOIR'
         AND (@SiteId IS NULL OR p.SiteId = @SiteId)
         AND (@SupId IS NULL OR p.SupervisorId = @SupId OR p.SupervisorId IS NULL)
       ORDER BY st.SiteCode, p.PanCode`,
      params
    );

    const crystallizerStatusRes = await executeQuery(
      `SELECT p.PanId, p.PanCode, p.PanName, st.SiteCode,
              cr.ReadingDate, cr.WaterLevelCm, cr.BrineDensityBe, cr.TemperatureC, cr.SaltBedThicknessCm,
              cr.CrystalFormation, cr.RakingStatus, cr.HarvestingStatus, cr.DensityStatus, cr.ApprovalStatus
       FROM dbo.Pans p
       INNER JOIN dbo.Sites st ON st.SiteId = p.SiteId
       OUTER APPLY (
         SELECT TOP 1 * FROM dbo.CrystallizerReadings c1 WHERE c1.PanId = p.PanId ORDER BY c1.ReadingDate DESC, c1.ReadingId DESC
       ) cr
       WHERE p.IsActive = 1 AND p.PanCategory = 'CRYSTALLIZER'
         AND (@SiteId IS NULL OR p.SiteId = @SiteId)
         AND (@SupId IS NULL OR p.SupervisorId = @SupId OR p.SupervisorId IS NULL)
       ORDER BY st.SiteCode, p.PanCode`,
      params
    );

    res.json({
      success: true,
      data: {
        weekKey,
        rules,
        kpis: {
          ...k,
          WeeklyAuditCompletionPct: auditCompletionPct,
        },
        activeAlerts: alertsRes.recordset,
        rakingProgress: rakingProgressRes.recordset,
        supervisorPerformance: supPerfRes.recordset,
        reservoirStatus: reservoirStatusRes.recordset,
        crystallizerStatus: crystallizerStatusRes.recordset,
      },
    });
  } catch (err) {
    next(err);
  }
}

module.exports = { getFieldOperationsDashboard };
