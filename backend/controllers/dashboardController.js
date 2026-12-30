const { executeQuery, sql } = require('../config/db');
const { getSaltpanScopeFilter } = require('../middleware/rbac');
const { round, calculateTargetAchievement, calculateCostPerMT } = require('../utils/calculations');
const { syncDailySalaryLedger } = require('../services/salaryLedgerService');
const { syncSevenDayIntervalReminders } = require('../services/panIntervalReminderService');
const { syncMonthlyPipeReminders } = require('../services/panPipeReminderService');
const { enrichPipeInspectionsWithS3Photos } = require('../services/s3Service');

function getDateWindow(query = {}) {
  const today = new Date().toISOString().slice(0, 10);
  const monthStart = `${today.slice(0, 8)}01`;
  return {
    today,
    startDate: query.startDate || monthStart,
    endDate: query.endDate || today,
  };
}

// ============================================================================
// SUPERVISOR DASHBOARD
// ============================================================================
async function getSupervisorDashboard(req, res, next) {
  try {
    await Promise.all([
      syncSevenDayIntervalReminders().catch(() => {}),
      syncMonthlyPipeReminders().catch(() => {}),
    ]);
    const today = new Date().toISOString().slice(0, 10);
    const scope = getSaltpanScopeFilter(req.user, 'SaltpanId');
    const panFilter = scope.clause;

    const kpiRes = await executeQuery(
      `SELECT
        (SELECT ISNULL(SUM(ProductionQuantityMT), 0) FROM dbo.SaltProduction WHERE ProductionDate = @Today AND Status <> 'REJECTED' AND ${panFilter}) AS TodaySaltMT,
        (SELECT ISNULL(SUM(CollectedQuantityMT), 0) FROM dbo.GypsumEntries WHERE EntryDate = @Today AND Status <> 'REJECTED' AND ${panFilter}) AS TodayGypsumMT,
        (SELECT ISNULL(AVG(DensityBe), 0) FROM dbo.PanReadings WHERE ReadingDate = @Today AND ${panFilter}) AS AvgDensityToday,
        (SELECT COUNT(*) FROM dbo.LabourAttendance WHERE AttendanceDate = @Today AND AttendanceStatus IN ('PRESENT','HALF_DAY') AND ${panFilter}) AS WorkersPresentToday,
        (SELECT COUNT(*) FROM dbo.LabourAttendance WHERE AttendanceDate = @Today AND AttendanceStatus = 'ABSENT' AND ${panFilter}) AS WorkersAbsentToday`,
      [{ name: 'Today', type: sql.Date, value: today }]
    );

    const [machineStatusIssuesRes, maintLogsRes, breakdownsRes, prodAlertsRes, harvestRemindersRes, plotInvalidRes, supNotifsRes] = await Promise.all([
      executeQuery(
        `SELECT m.MachineId, m.MachineCode, m.MachineName, m.TotalCount,
                l.StatusLogId, l.EntryDate, l.IssueNotWorkingCount, l.GivenForRepairCount,
                l.IssueDetails, l.RepairStatus, l.ExpectedReturnDate
         FROM dbo.Machines m
         OUTER APPLY (
           SELECT TOP 1 *
           FROM dbo.MachineDailyStatusLogs ml
           WHERE ml.MachineId = m.MachineId
           ORDER BY ml.EntryDate DESC, ml.StatusLogId DESC
         ) l
         WHERE m.IsActive = 1
           AND (ISNULL(l.IssueNotWorkingCount, 0) > 0 OR ISNULL(l.GivenForRepairCount, 0) > 0 OR ISNULL(l.RepairStatus, 'NONE') IN ('PENDING', 'IN_REPAIR'))
         ORDER BY l.EntryDate DESC`
      ),
      executeQuery(
        `SELECT TOP 8 ml.MaintenanceId, eq.EquipmentCode, eq.EquipmentName, ml.MaintenanceType,
                ml.IssueDescription, ml.Status, ml.RequestDate
         FROM dbo.MaintenanceLogs ml
         INNER JOIN dbo.Equipment eq ON eq.EquipmentId = ml.EquipmentId
         WHERE ml.Status <> 'COMPLETED'
         ORDER BY ml.RequestDate DESC`
      ),
      executeQuery(
        `SELECT TOP 8 br.BreakdownId, eq.EquipmentCode, eq.EquipmentName, br.ProblemDescription,
                br.Severity, br.Status, br.BreakdownDate
         FROM dbo.BreakdownRecords br
         INNER JOIN dbo.Equipment eq ON eq.EquipmentId = br.EquipmentId
         WHERE br.Status <> 'RESOLVED'
         ORDER BY br.BreakdownDate DESC`
      ),
      executeQuery(
        `SELECT TOP 10 pa.AlertId, pa.AlertType, pa.Severity, pa.Title, pa.Message, pa.CreatedAt,
                s.Location, s.PanNumber, s.PanName
         FROM dbo.ProductionAlerts pa
         INNER JOIN dbo.Saltpans s ON s.SaltpanId = pa.SaltpanId
         WHERE pa.IsAcknowledged = 0 AND (${panFilter.replace(/SaltpanId/g, 'pa.SaltpanId')})
         ORDER BY pa.CreatedAt DESC`
      ),
      executeQuery(
        `SELECT s.SaltpanId, s.Location, s.PanNumber, s.PanName, s.WaterSuppliedDate, s.ExpectedHarvestDate
         FROM dbo.Saltpans s
         WHERE s.IsActive = 1 AND s.PanCategory = 'PATTHY' AND s.WaterSupplyDone = 1
           AND s.ExpectedHarvestDate = @Today AND (${panFilter.replace(/SaltpanId/g, 's.SaltpanId')})
         ORDER BY s.Location, s.PanNumber`,
        [{ name: 'Today', type: sql.Date, value: today }]
      ),
      executeQuery(
        `SELECT dpe.PlotEntryId, dpe.EntryDate, dpe.LocationCode, dpe.PlotName,
                dpe.ValidationAlertReason
         FROM dbo.DailyPlotEntries dpe
         INNER JOIN dbo.LocationPlots lp ON lp.PlotId = dpe.PlotId
         WHERE dpe.IsInvalidData = 1 AND dpe.IsDeleted = 0
           AND (${panFilter.replace(/SaltpanId/g, 'lp.SaltpanId')})
         ORDER BY dpe.EntryDate DESC, dpe.UpdatedAt DESC`
      ),
      executeQuery(
        `SELECT TOP 50 NotificationId, Title, Message, NotificationType, RelatedModule, RelatedRecordId, IsRead, CreatedAt
         FROM dbo.Notifications
         WHERE (UserId = @UserId OR RoleTarget IN ('SUPERVISOR', 'ALL'))
           AND ISNULL(RelatedModule, '') NOT IN ('PanPipeInspections', 'PanPipeMonthlyReminder')
         ORDER BY CreatedAt DESC`,
        [{ name: 'UserId', type: sql.Int, value: req.user.userId }]
      ),
    ]);

    const maintenanceItems = [
      ...(machineStatusIssuesRes.recordset || []).map((m) => ({
        Key: `MCH-${m.MachineId}`,
        Type: 'Machinery Status',
        ItemName: `${m.MachineName} (${m.MachineCode})`,
        Details: `${m.IssueNotWorkingCount || 0} issue(s), ${m.GivenForRepairCount || 0} in repair${m.IssueDetails ? ` — ${m.IssueDetails}` : ''}`,
        Status: m.RepairStatus && m.RepairStatus !== 'NONE' ? m.RepairStatus : 'ISSUE',
        Date: m.EntryDate,
      })),
      ...(breakdownsRes.recordset || []).map((b) => ({
        Key: `BD-${b.BreakdownId}`,
        Type: 'Breakdown',
        ItemName: `${b.EquipmentName} (${b.EquipmentCode})`,
        Details: `${b.ProblemDescription} [${b.Severity}]`,
        Status: b.Status,
        Date: b.BreakdownDate,
      })),
      ...(maintLogsRes.recordset || []).map((ml) => ({
        Key: `MNT-${ml.MaintenanceId}`,
        Type: ml.MaintenanceType || 'Maintenance',
        ItemName: `${ml.EquipmentName} (${ml.EquipmentCode})`,
        Details: ml.IssueDescription,
        Status: ml.Status,
        Date: ml.RequestDate,
      })),
    ];

    const alertReminders = [
      ...(harvestRemindersRes.recordset || []).map((h) => ({
        Key: `HRV-${h.SaltpanId}`,
        Category: '15-Day Harvest Reminder',
        Title: `${h.Location} / ${h.PanNumber} Harvest Due Today`,
        Message: `15 days completed since water supply on ${String(h.WaterSuppliedDate).slice(0, 10)}. Inspect & harvest salt today.`,
        Severity: 'WARNING',
        Date: h.ExpectedHarvestDate,
      })),
      ...(prodAlertsRes.recordset || []).map((a) => ({
        Key: `ALT-${a.AlertId}`,
        Category: a.AlertType || 'Pan Validation Alert',
        Title: `${a.Location || ''} ${a.PanNumber}: ${a.Title}`,
        Message: a.Message,
        Severity: a.Severity || 'WARNING',
        Date: a.CreatedAt,
      })),
      ...(plotInvalidRes.recordset || []).map((p) => ({
        Key: `PLT-${p.PlotEntryId}`,
        Category: 'Plot Count Mismatch',
        Title: `${p.LocationCode} / ${p.PlotName}`,
        Message: p.ValidationAlertReason || 'Plot Patthy/Theppam count mismatch alert',
        Severity: 'WARNING',
        Date: p.EntryDate,
      })),
      ...(supNotifsRes.recordset || []).map((n) => ({
        Key: `NTF-${n.NotificationId}`,
        Category: n.NotificationType || 'Reminder',
        Title: n.Title,
        Message: n.Message,
        Severity: n.NotificationType?.includes('CRITICAL') ? 'CRITICAL' : 'INFO',
        Date: n.CreatedAt,
      })),
    ];

    res.json({
      success: true,
      data: {
        today,
        kpis: {
          ...kpiRes.recordset[0],
          MaintenanceCount: maintenanceItems.length,
          AlertsRemindersCount: alertReminders.length,
        },
        maintenanceItems,
        alertReminders,
      },
    });
  } catch (err) {
    next(err);
  }
}

// ============================================================================
// MANAGER DASHBOARD
// ============================================================================
async function getManagerDashboard(req, res, next) {
  try {
    const { today, startDate, endDate } = getDateWindow(req.query);
    const assignedIds = (req.user.assignedSaltpanIds || []).map(Number).filter(Boolean);
    const hasAssigned = assignedIds.length > 0;
    const panFilter = hasAssigned ? `SaltpanId IN (${assignedIds.join(',')})` : '1=1';

    const assignedPlotsRes = await executeQuery(
      `SELECT DISTINCT lp.PlotId, lp.LocationCode, lp.LocationName, lp.PlotName, lp.PatthyCount, lp.TheppamCount, lp.SaltpanId
       FROM dbo.UserSaltpanAssignments usa
       INNER JOIN dbo.LocationPlots lp ON lp.SaltpanId = usa.SaltpanId AND lp.IsActive = 1
       WHERE usa.UserId = @UserId AND usa.IsActive = 1
       ORDER BY lp.LocationCode, lp.PlotName`,
      [{ name: 'UserId', type: sql.Int, value: req.user.userId }]
    );
    const assignedPlots = assignedPlotsRes.recordset || [];
    const plotIds = assignedPlots.map((p) => p.PlotId).filter(Boolean);
    const assignedPansRes = plotIds.length > 0
      ? await executeQuery(
        `SELECT SaltpanId, PanNumber, PanName, Location, PanCategory, PlotId, Status
         FROM dbo.Saltpans
         WHERE IsActive = 1 AND PlotId IN (${plotIds.join(',')}) AND PanCategory IN ('PATTHY', 'THEPPAM')
         ORDER BY Location, PlotId, PanCategory, PanNumber`
      )
      : { recordset: [] };
    const assignedPans = assignedPansRes.recordset || [];

    const kpiRes = await executeQuery(
      `SELECT
        ${assignedPans.length} AS AssignedSaltpans,
        ${assignedPlots.length} AS AssignedPlotsCount,
        (SELECT COUNT(*) FROM dbo.Approvals WHERE CurrentStatus IN ('SUBMITTED','UNDER_REVIEW','CORRECTION_REQUESTED') AND (${hasAssigned ? `SaltpanId IS NULL OR ${panFilter}` : '1=1'})) AS PendingVerifications,
        (SELECT COUNT(*) FROM dbo.DailyEntries WHERE Status = 'APPROVED' AND EntryDate BETWEEN @StartDate AND @EndDate AND ${panFilter}) AS ApprovedReports,
        (SELECT COUNT(*) FROM dbo.DailyEntries WHERE Status = 'REJECTED' AND EntryDate BETWEEN @StartDate AND @EndDate AND ${panFilter}) AS RejectedReports,
        (SELECT ISNULL(SUM(ProductionQuantityMT), 0) FROM dbo.SaltProduction WHERE ProductionDate = @Today AND Status <> 'REJECTED' AND ${panFilter}) AS TodaySaltMT,
        (SELECT ISNULL(SUM(ProductionQuantityMT), 0) FROM dbo.SaltProduction WHERE ProductionDate BETWEEN @StartDate AND @EndDate AND Status <> 'REJECTED' AND ${panFilter}) AS MonthlySaltMT,
        (SELECT ISNULL(SUM(CollectedQuantityMT), 0) FROM dbo.GypsumEntries WHERE EntryDate = @Today AND Status <> 'REJECTED' AND ${panFilter}) AS TodayGypsumMT,
        (SELECT ISNULL(SUM(CollectedQuantityMT), 0) FROM dbo.GypsumEntries WHERE EntryDate BETWEEN @StartDate AND @EndDate AND Status <> 'REJECTED' AND ${panFilter}) AS MonthlyGypsumMT,
        (SELECT COUNT(*) FROM dbo.LabourAttendance WHERE AttendanceDate = @Today AND AttendanceStatus IN ('PRESENT','HALF_DAY') AND ${panFilter}) AS WorkersPresentToday,
        (SELECT COUNT(*) FROM dbo.LabourAttendance WHERE AttendanceDate = @Today AND AttendanceStatus = 'ABSENT' AND ${panFilter}) AS WorkersAbsentToday,
        (SELECT COUNT(*) FROM dbo.PanDailyEntries WHERE EntryDate = @Today AND IsDraft = 0 AND ${panFilter}) AS TodayPanReports,
        (SELECT COUNT(*) FROM dbo.PanDailyEntries WHERE IsDraft = 0 AND ApprovalStatus IN ('SUBMITTED','PENDING','PENDING MANAGER REVIEW') AND ${panFilter}) AS PendingPanReviews,
        (SELECT ISNULL(SUM(IntakeKL), 0) FROM dbo.DailyWaterEntries WHERE EntryDate = @Today AND Status <> 'REJECTED' AND (${hasAssigned ? `SaltpanId IS NULL OR ${panFilter}` : '1=1'})) AS TodayWaterSuppliedKL,
        (SELECT ISNULL(SUM(IntakeKL), 0) FROM dbo.DailyWaterEntries WHERE EntryDate BETWEEN @StartDate AND @EndDate AND Status <> 'REJECTED' AND (${hasAssigned ? `SaltpanId IS NULL OR ${panFilter}` : '1=1'})) AS MonthlyWaterSuppliedKL,
        (SELECT COUNT(*) FROM dbo.PanReadings WHERE ReadingDate = @Today AND Status <> 'REJECTED' AND ${panFilter}) AS BrineReadingsToday,
        (SELECT ISNULL(CAST(AVG(DensityBe) AS DECIMAL(6, 2)), 0) FROM dbo.PanReadings WHERE ReadingDate BETWEEN @StartDate AND @EndDate AND Status <> 'REJECTED' AND ${panFilter}) AS AvgBrineDensityBe,
        (SELECT COUNT(*) FROM dbo.BreakdownRecords WHERE Status <> 'RESOLVED') AS OpenBreakdowns`,
      [
        { name: 'Today', type: sql.Date, value: today },
        { name: 'StartDate', type: sql.Date, value: startDate },
        { name: 'EndDate', type: sql.Date, value: endDate },
      ]
    );

    const endD = new Date(endDate);
    const targetRes = await executeQuery(
      `SELECT ISNULL(SUM(pt.TargetQuantityMT), 0) AS MonthlyTargetMT
       FROM dbo.ProductionTargets pt
       INNER JOIN dbo.Products p ON p.ProductId = pt.ProductId AND p.Category = 'SALT'
       WHERE pt.TargetYear = @Yr AND pt.TargetMonth = @Mo AND pt.IsActive = 1`,
      [
        { name: 'Yr', type: sql.Int, value: endD.getUTCFullYear() },
        { name: 'Mo', type: sql.Int, value: endD.getUTCMonth() + 1 },
      ]
    );
    const monthlyTargetMT = Number(targetRes.recordset[0]?.MonthlyTargetMT || 0);
    const monthlySaltMT = Number(kpiRes.recordset[0]?.MonthlySaltMT || 0);

    const pendingQueue = await executeQuery(
      `SELECT TOP 20 a.ApprovalId, a.ModuleName, a.RecordId, a.CurrentStatus, a.SubmittedAt, a.CorrectionReason,
              s.PanNumber, s.PanName, sub.FullName AS SubmittedByName,
              de.EntryDate, de.SaltProductionMT, de.GypsumCollectedMT, de.BrineDensityBe, de.RawSeawaterReceivedKL
       FROM dbo.Approvals a
       LEFT JOIN dbo.Saltpans s ON s.SaltpanId = a.SaltpanId
       INNER JOIN dbo.Users sub ON sub.UserId = a.SubmittedBy
       LEFT JOIN dbo.DailyEntries de ON de.DailyEntryId = a.DailyEntryId
       WHERE a.CurrentStatus IN ('SUBMITTED','UNDER_REVIEW','CORRECTION_REQUESTED')
       ORDER BY a.SubmittedAt DESC`
    );

    const [recentWaterRes, recentBrineRes, recentGypsumRes, workerPermRes, pipeInspectionsRes] = await Promise.all([
      executeQuery(
        `SELECT TOP 6 we.WaterEntryId, we.EntryDate, we.IntakeKL, we.WaterLevelCm, we.Status,
                ISNULL(s.PanNumber, 'Reservoir') AS PanNumber, s.Location
         FROM dbo.DailyWaterEntries we
         LEFT JOIN dbo.Saltpans s ON s.SaltpanId = we.SaltpanId
         WHERE we.Status <> 'REJECTED'
         ORDER BY we.EntryDate DESC, we.WaterEntryId DESC`
      ),
      executeQuery(
        `SELECT TOP 6 pr.ReadingId, pr.ReadingDate, pr.DensityBe, pr.WaterLevelCm, pr.TemperatureC, pr.IsAbnormal,
                s.PanNumber, s.Location
         FROM dbo.PanReadings pr
         INNER JOIN dbo.Saltpans s ON s.SaltpanId = pr.SaltpanId
         WHERE pr.Status <> 'REJECTED'
         ORDER BY pr.ReadingDate DESC, pr.ReadingId DESC`
      ),
      executeQuery(
        `SELECT TOP 6 ge.GypsumEntryId, ge.EntryDate, ge.CollectedQuantityMT, ge.Status,
                ISNULL(s.PanNumber, ISNULL(ge.CollectionArea, 'Common')) AS PanNumber, s.Location
         FROM dbo.GypsumEntries ge
         LEFT JOIN dbo.Saltpans s ON s.SaltpanId = ge.SaltpanId
         WHERE ge.Status <> 'REJECTED'
         ORDER BY ge.EntryDate DESC, ge.GypsumEntryId DESC`
      ),
      executeQuery(
        `SELECT TOP 20 w.*, s.PanNumber, s.PanName, COALESCE(w.Location, s.Location) AS AreaLocation,
                ru.FullName AS RequestedByName
         FROM dbo.WorkerPermissionRequests w
         LEFT JOIN dbo.Saltpans s ON s.SaltpanId = w.SaltpanId
         INNER JOIN dbo.Users ru ON ru.UserId = w.RequestedBy
         WHERE w.Status = 'PENDING'
         ORDER BY w.RequestDate DESC, w.RequestId DESC`
      ),
      executeQuery(
        `IF OBJECT_ID('dbo.PanPipeInspections', 'U') IS NOT NULL
         BEGIN
           SELECT TOP 25 p.*, s.PanNumber, s.PanName, s.Location, u.FullName AS UploadedByName
           FROM dbo.PanPipeInspections p
           INNER JOIN dbo.Saltpans s ON s.SaltpanId = p.SaltpanId
           INNER JOIN dbo.Users u ON u.UserId = p.UploadedBy
           ORDER BY p.InspectionDate DESC, p.InspectionId DESC
         END
         ELSE SELECT TOP 0 CAST(NULL AS INT) AS InspectionId`
      ),
    ]);

    const pipeInspections = await enrichPipeInspectionsWithS3Photos(pipeInspectionsRes.recordset || []);
    const dirtyPipesCount = pipeInspections.filter((p) => p.AiStatus === 'DIRTY').length;

    res.json({
      success: true,
      data: {
        startDate,
        endDate,
        kpis: {
          ...kpiRes.recordset[0],
          PendingWorkerPermissionsCount: workerPermRes.recordset.length,
          DirtyPipesCount: dirtyPipesCount,
          MonthlyTargetMT: monthlyTargetMT,
          TargetAchievementPct: calculateTargetAchievement(monthlySaltMT, monthlyTargetMT),
        },
        pendingQueue: pendingQueue.recordset,
        pendingWorkerPermissions: workerPermRes.recordset,
        pipeInspections,
        assignedPlots: assignedPlots.map((pl) => ({
          ...pl,
          Pans: assignedPans.filter((p) => p.PlotId === pl.PlotId),
        })),
        assignedPans,
        recentWaterEntries: recentWaterRes.recordset,
        recentBrineReadings: recentBrineRes.recordset,
        recentGypsumEntries: recentGypsumRes.recordset,
      },
    });
  } catch (err) {
    next(err);
  }
}

// ============================================================================
// MD CONSOLIDATED MANAGEMENT DASHBOARD
// ============================================================================
async function getMdDashboard(req, res, next) {
  try {
    const { today, startDate, endDate } = getDateWindow(req.query);
    const saltpanId = req.query.saltpanId ? parseInt(req.query.saltpanId, 10) : null;
    const productId = req.query.productId ? parseInt(req.query.productId, 10) : null;
    const supervisorId = req.query.supervisorId ? parseInt(req.query.supervisorId, 10) : null;
    const status = req.query.status || null;
    const areaLocation = (req.query.areaLocation || '').trim() || null;
    const productType = String(req.query.productType || 'SALT').toUpperCase() === 'GYPSUM' ? 'GYPSUM' : 'SALT';

    const params = [
      { name: 'Today', type: sql.Date, value: today },
      { name: 'StartDate', type: sql.Date, value: startDate },
      { name: 'EndDate', type: sql.Date, value: endDate },
      { name: 'SaltpanId', type: sql.Int, value: saltpanId },
      { name: 'ProductId', type: sql.Int, value: productId },
      { name: 'SupervisorId', type: sql.Int, value: supervisorId },
      { name: 'Status', type: sql.NVarChar(30), value: status },
      { name: 'AreaLocation', type: sql.NVarChar(100), value: areaLocation },
    ];

    const [
      salarySummary,
      kpiRes,
      dailySaltTrend,
      gypsumTrend,
      monthlyComparison,
      panComparisonRes,
      waterUtilRes,
      densityTrend,
      labourExpenses,
      expensesByCategory,
      stockVsDispatch,
      recentDailyReports,
      pendingApprovalsList,
      breakdownsList,
      lowStockAlerts,
      operationalExceptions,
      panStatsRes,
      settingsRes,
      loadInRes,
      loadOutRes,
      areaProdRes,
      sectionProdRes,
      yearlyProdRes,
      saltStockRes,
      machineRowsRes,
      machineTypesRes,
      workerPermPendingRes,
      mdPipeInspectionsRes,
    ] = await Promise.all([
      syncDailySalaryLedger(today),
      executeQuery(
        `SELECT
          (SELECT COUNT(*) FROM dbo.Saltpans WHERE IsActive = 1) AS TotalSaltpans,
          (SELECT COUNT(*) FROM dbo.Saltpans WHERE IsActive = 1 AND Status = 'ACTIVE') AS ActiveSaltpans,
          (SELECT ISNULL(SUM(ProductionQuantityMT),0) FROM dbo.SaltProduction WHERE ProductionDate = @Today AND Status = 'APPROVED' AND (@SaltpanId IS NULL OR SaltpanId = @SaltpanId) AND (@ProductId IS NULL OR ProductId = @ProductId)) AS TodaySaltProductionMT,
          (SELECT ISNULL(SUM(ProductionQuantityMT),0) FROM dbo.SaltProduction WHERE ProductionDate BETWEEN @StartDate AND @EndDate AND Status = 'APPROVED' AND (@SaltpanId IS NULL OR SaltpanId = @SaltpanId) AND (@ProductId IS NULL OR ProductId = @ProductId)) AS MonthlySaltProductionMT,
          (SELECT ISNULL(SUM(CollectedQuantityMT),0) FROM dbo.GypsumEntries WHERE EntryDate = @Today AND Status = 'APPROVED' AND (@SaltpanId IS NULL OR SaltpanId = @SaltpanId)) AS TodayGypsumMT,
          (SELECT ISNULL(SUM(CollectedQuantityMT),0) FROM dbo.GypsumEntries WHERE EntryDate BETWEEN @StartDate AND @EndDate AND Status = 'APPROVED' AND (@SaltpanId IS NULL OR SaltpanId = @SaltpanId)) AS MonthlyGypsumMT,
          (SELECT ISNULL(SUM(Amount),0) FROM dbo.ExpenseRegister WHERE ExpenseDate BETWEEN @StartDate AND @EndDate AND Status = 'APPROVED' AND (@SaltpanId IS NULL OR SaltpanId = @SaltpanId)) AS OperatingExpenses,
          (SELECT COUNT(*) FROM dbo.LabourAttendance WHERE AttendanceDate = @Today AND AttendanceStatus IN ('PRESENT','HALF_DAY') AND (@SaltpanId IS NULL OR SaltpanId = @SaltpanId)) AS WorkersPresentToday,
          (SELECT COUNT(*) FROM dbo.LabourAttendance WHERE AttendanceDate = @Today AND AttendanceStatus = 'ABSENT' AND (@SaltpanId IS NULL OR SaltpanId = @SaltpanId)) AS WorkersAbsentToday,
          (SELECT COUNT(*) FROM dbo.Approvals WHERE CurrentStatus IN ('SUBMITTED','UNDER_REVIEW','CORRECTION_REQUESTED')) AS PendingWorkflowApprovals,
          (SELECT COUNT(*) FROM dbo.WorkerPermissionRequests WHERE Status = 'PENDING') AS PendingWorkerPermissions,
          (SELECT COUNT(*) FROM dbo.PanDailyEntries WHERE IsDraft = 0 AND ApprovalStatus IN ('SUBMITTED','PENDING','PENDING MANAGER REVIEW')) AS PendingPanReviews`,
        params
      ),
      executeQuery(
        `SELECT CONVERT(VARCHAR(10), ProductionDate, 120) AS Date, SUM(ProductionQuantityMT) AS SaltMT, SUM(HarvestedQuantityMT) AS HarvestedMT
         FROM dbo.SaltProduction
         WHERE ProductionDate BETWEEN @StartDate AND @EndDate AND Status = 'APPROVED'
           AND (@SaltpanId IS NULL OR SaltpanId = @SaltpanId)
         GROUP BY ProductionDate
         ORDER BY ProductionDate`,
        params
      ),
      executeQuery(
        `SELECT CONVERT(VARCHAR(10), EntryDate, 120) AS Date, SUM(FormationQuantityMT) AS FormationMT, SUM(CollectedQuantityMT) AS CollectedMT
         FROM dbo.GypsumEntries
         WHERE EntryDate BETWEEN @StartDate AND @EndDate AND Status = 'APPROVED'
           AND (@SaltpanId IS NULL OR SaltpanId = @SaltpanId)
         GROUP BY EntryDate
         ORDER BY EntryDate`,
        params
      ),
      executeQuery(
        productType === 'GYPSUM'
          ? `SELECT
                COALESCE(gp.MonthKey, er.MonthKey) AS MonthKey,
                ISNULL(gp.SaltMT, 0) AS SaltMT,
                ISNULL(er.ExpenseINR, 0) AS ExpenseINR
             FROM (
               SELECT FORMAT(g.EntryDate, 'yyyy-MM') AS MonthKey, SUM(g.CollectedQuantityMT) AS SaltMT
               FROM dbo.GypsumEntries g
               LEFT JOIN dbo.Saltpans s ON s.SaltpanId = g.SaltpanId
               WHERE g.Status = 'APPROVED'
                 AND (@SaltpanId IS NULL OR g.SaltpanId = @SaltpanId)
                 AND (@AreaLocation IS NULL OR s.Location = @AreaLocation)
               GROUP BY FORMAT(g.EntryDate, 'yyyy-MM')
             ) gp
             FULL OUTER JOIN (
               SELECT FORMAT(e.ExpenseDate, 'yyyy-MM') AS MonthKey, SUM(e.Amount) AS ExpenseINR
               FROM dbo.ExpenseRegister e
               LEFT JOIN dbo.Saltpans s ON s.SaltpanId = e.SaltpanId
               WHERE e.Status = 'APPROVED'
                 AND (@SaltpanId IS NULL OR e.SaltpanId = @SaltpanId)
                 AND (@AreaLocation IS NULL OR s.Location = @AreaLocation)
               GROUP BY FORMAT(e.ExpenseDate, 'yyyy-MM')
             ) er ON er.MonthKey = gp.MonthKey
             ORDER BY MonthKey`
          : `SELECT
                COALESCE(sp.MonthKey, er.MonthKey) AS MonthKey,
                ISNULL(sp.SaltMT, 0) AS SaltMT,
                ISNULL(er.ExpenseINR, 0) AS ExpenseINR
             FROM (
               SELECT FORMAT(p.ProductionDate, 'yyyy-MM') AS MonthKey, SUM(p.ProductionQuantityMT) AS SaltMT
               FROM dbo.SaltProduction p
               LEFT JOIN dbo.Saltpans s ON s.SaltpanId = p.SaltpanId
               WHERE p.Status = 'APPROVED'
                 AND (@SaltpanId IS NULL OR p.SaltpanId = @SaltpanId)
                 AND (@AreaLocation IS NULL OR s.Location = @AreaLocation)
               GROUP BY FORMAT(p.ProductionDate, 'yyyy-MM')
             ) sp
             FULL OUTER JOIN (
               SELECT FORMAT(e.ExpenseDate, 'yyyy-MM') AS MonthKey, SUM(e.Amount) AS ExpenseINR
               FROM dbo.ExpenseRegister e
               LEFT JOIN dbo.Saltpans s ON s.SaltpanId = e.SaltpanId
               WHERE e.Status = 'APPROVED'
                 AND (@SaltpanId IS NULL OR e.SaltpanId = @SaltpanId)
                 AND (@AreaLocation IS NULL OR s.Location = @AreaLocation)
               GROUP BY FORMAT(e.ExpenseDate, 'yyyy-MM')
             ) er ON er.MonthKey = sp.MonthKey
             ORDER BY MonthKey`,
        params
      ),
      executeQuery(
        `EXEC dbo.sp_GetProductionSummary @StartDate = @StartDate, @EndDate = @EndDate, @SaltpanId = @SaltpanId`,
        params
      ),
      executeQuery(
        `EXEC dbo.sp_GetWaterBalanceSummary @StartDate = @StartDate, @EndDate = @EndDate, @SaltpanId = @SaltpanId`,
        params
      ),
      executeQuery(
        `SELECT CONVERT(VARCHAR(10), ReadingDate, 120) AS Date,
                CAST(AVG(DensityBe) AS DECIMAL(6,2)) AS AvgDensityBe,
                MAX(DensityBe) AS MaxDensityBe,
                MIN(DensityBe) AS MinDensityBe
         FROM dbo.PanReadings
         WHERE ReadingDate BETWEEN @StartDate AND @EndDate
           AND (@SaltpanId IS NULL OR SaltpanId = @SaltpanId)
         GROUP BY ReadingDate
         ORDER BY ReadingDate`,
        params
      ),
      executeQuery(
        `SELECT CONVERT(VARCHAR(10), AttendanceDate, 120) AS Date,
                SUM(CalculatedWage) AS WageAmount,
                COUNT(*) AS WorkerCount
         FROM dbo.LabourAttendance
         WHERE AttendanceDate BETWEEN @StartDate AND @EndDate AND Status <> 'REJECTED'
           AND (@SaltpanId IS NULL OR SaltpanId = @SaltpanId)
         GROUP BY AttendanceDate
         ORDER BY AttendanceDate`,
        params
      ),
      executeQuery(
        `SELECT ec.CategoryName, ISNULL(SUM(er.Amount), 0) AS Amount
         FROM dbo.ExpenseCategories ec
         LEFT JOIN dbo.ExpenseRegister er
           ON er.CategoryId = ec.CategoryId
           AND er.ExpenseDate BETWEEN @StartDate AND @EndDate
           AND er.Status = 'APPROVED'
           AND (@SaltpanId IS NULL OR er.SaltpanId = @SaltpanId)
         WHERE ec.IsActive = 1
         GROUP BY ec.CategoryName
         ORDER BY Amount DESC`,
        params
      ),
      executeQuery(
        `SELECT p.ProductName,
                ISNULL(sr.ClosingStockMT, 0) AS ClosingStockMT,
                ISNULL((SELECT SUM(d.QuantityMT) FROM dbo.DispatchRegister d WHERE d.ProductId = p.ProductId AND d.DispatchDate BETWEEN @StartDate AND @EndDate AND d.DeliveryStatus <> 'CANCELLED'), 0) AS DispatchedMT
         FROM dbo.Products p
         LEFT JOIN dbo.StockRegister sr ON sr.ProductId = p.ProductId AND sr.SaltpanId IS NULL
         WHERE p.IsActive = 1
         ORDER BY p.ProductId`,
        params
      ),
      executeQuery(
        `SELECT TOP 15 de.DailyEntryId, de.EntryDate, de.Shift, s.PanNumber, s.PanName,
                u.FullName AS SupervisorName, de.SaltProductionMT, de.GypsumCollectedMT,
                de.BrineDensityBe, de.RawSeawaterReceivedKL, de.Status
         FROM dbo.DailyEntries de
         INNER JOIN dbo.Saltpans s ON s.SaltpanId = de.SaltpanId
         INNER JOIN dbo.Users u ON u.UserId = de.SupervisorId
         WHERE de.EntryDate BETWEEN @StartDate AND @EndDate
           AND (@SaltpanId IS NULL OR de.SaltpanId = @SaltpanId)
           AND (@SupervisorId IS NULL OR de.SupervisorId = @SupervisorId)
           AND (@Status IS NULL OR de.Status = @Status)
         ORDER BY de.EntryDate DESC, de.DailyEntryId DESC`,
        params
      ),
      executeQuery(
        `SELECT TOP 15 a.ApprovalId, a.ModuleName, a.RecordId, a.CurrentStatus, a.SubmittedAt,
                s.PanNumber, s.PanName, u.FullName AS SubmittedByName
         FROM dbo.Approvals a
         LEFT JOIN dbo.Saltpans s ON s.SaltpanId = a.SaltpanId
         INNER JOIN dbo.Users u ON u.UserId = a.SubmittedBy
         WHERE a.CurrentStatus IN ('SUBMITTED','UNDER_REVIEW','CORRECTION_REQUESTED')
         ORDER BY a.SubmittedAt DESC`
      ),
      executeQuery(
        `SELECT TOP 10 br.BreakdownId, eq.EquipmentCode, eq.EquipmentName, br.Severity, br.Status, br.BreakdownDate, br.ProblemDescription, s.PanNumber
         FROM dbo.BreakdownRecords br
         INNER JOIN dbo.Equipment eq ON eq.EquipmentId = br.EquipmentId
         LEFT JOIN dbo.Saltpans s ON s.SaltpanId = br.SaltpanId
         WHERE br.Status <> 'RESOLVED'
         ORDER BY br.BreakdownDate DESC`
      ),
      executeQuery(
        `SELECT sr.ProductId, p.ProductCode, p.ProductName, p.Unit, sr.ClosingStockMT, p.ReorderLevelMT
         FROM dbo.StockRegister sr
         INNER JOIN dbo.Products p ON p.ProductId = sr.ProductId
         WHERE sr.SaltpanId IS NULL AND p.IsActive = 1 AND sr.ClosingStockMT <= p.ReorderLevelMT`
      ),
      executeQuery(
        `SELECT TOP 10 'ABNORMAL_DENSITY' AS ExceptionType, pr.ReadingDate AS EventDate,
                CONCAT(s.PanNumber, ': ', pr.DensityBe, ' Be (Level ', pr.WaterLevelCm, ' cm)') AS Details
         FROM dbo.PanReadings pr
         INNER JOIN dbo.Saltpans s ON s.SaltpanId = pr.SaltpanId
         WHERE pr.IsAbnormal = 1 AND pr.ReadingDate BETWEEN @StartDate AND @EndDate
         ORDER BY pr.ReadingDate DESC`,
        params
      ),
      executeQuery(`
        SELECT
          (SELECT COUNT(DISTINCT LocationCode) FROM dbo.LocationPlots WHERE IsActive = 1) AS TotalAreas,
          (SELECT ISNULL(SUM(AreaAcres), 0) FROM dbo.Saltpans WHERE IsActive = 1) AS TotalAcres,
          (SELECT COUNT(*) FROM dbo.Saltpans WHERE PanCategory = 'PATTHY') AS TotalPatthy,
          (SELECT COUNT(*) FROM dbo.Saltpans WHERE PanCategory = 'PATTHY' AND IsActive = 1 AND Status = 'ACTIVE') AS ActivePatthy,
          (SELECT COUNT(*) FROM dbo.Saltpans WHERE PanCategory = 'PATTHY' AND (IsActive = 0 OR Status <> 'ACTIVE')) AS InactivePatthy,
          (SELECT COUNT(*) FROM dbo.Saltpans WHERE PanCategory = 'THEPPAM') AS TotalTheppam,
          (SELECT COUNT(*) FROM dbo.Saltpans WHERE PanCategory = 'THEPPAM' AND IsActive = 1 AND Status = 'ACTIVE') AS ActiveTheppam,
          (SELECT COUNT(*) FROM dbo.Saltpans WHERE PanCategory = 'THEPPAM' AND (IsActive = 0 OR Status <> 'ACTIVE')) AS InactiveTheppam,
          (SELECT ISNULL(SUM(ISNULL(sp.ProductionQuantityMT, 0)), 0) FROM dbo.SaltProduction sp INNER JOIN dbo.Saltpans s ON s.SaltpanId = sp.SaltpanId WHERE sp.ProductionDate BETWEEN @StartDate AND @EndDate AND sp.Status = 'APPROVED' AND s.IsActive = 1 AND s.Status = 'ACTIVE') AS ActivePanProductionMT,
          (SELECT ISNULL(SUM(ISNULL(sp.ProductionQuantityMT, 0)), 0) FROM dbo.SaltProduction sp INNER JOIN dbo.Saltpans s ON s.SaltpanId = sp.SaltpanId WHERE sp.ProductionDate BETWEEN @StartDate AND @EndDate AND sp.Status = 'APPROVED' AND (s.IsActive = 0 OR s.Status <> 'ACTIVE')) AS InactivePanProductionMT,
          (SELECT ISNULL(SUM(ISNULL(sp.ProductionQuantityMT, 0)), 0) FROM dbo.SaltProduction sp INNER JOIN dbo.Saltpans s ON s.SaltpanId = sp.SaltpanId WHERE sp.ProductionDate = @EndDate AND sp.Status = 'APPROVED' AND s.IsActive = 1 AND s.Status = 'ACTIVE') AS ActiveNewProductionMT,
          (SELECT ISNULL(SUM(ISNULL(sp.ProductionQuantityMT, 0)), 0) FROM dbo.SaltProduction sp INNER JOIN dbo.Saltpans s ON s.SaltpanId = sp.SaltpanId WHERE sp.ProductionDate = DATEADD(DAY, -1, @EndDate) AND sp.Status = 'APPROVED' AND s.IsActive = 1 AND s.Status = 'ACTIVE') AS ActiveOldProductionMT
      `, params),
      executeQuery(`
        SELECT SettingKey, SettingValue FROM dbo.ReportSettings
        WHERE SettingKey IN ('MD_LOAD_IN_COST_PER_MT', 'MD_LOAD_OUT_COST_PER_MT', 'GYPSUM_LOAD_IN_COST_PER_MT', 'GYPSUM_LOAD_OUT_COST_PER_MT')
      `),
      executeQuery(`
        SELECT COUNT(*) AS IncomingLoads,
               ISNULL(SUM(st.QuantityMT), 0) AS IncomingQtyMT,
               ISNULL(SUM(CASE WHEN p.Category = 'GYPSUM' THEN st.QuantityMT ELSE 0 END), 0) AS GypsumIncomingQtyMT,
               ISNULL(SUM(CASE WHEN p.Category <> 'GYPSUM' THEN st.QuantityMT ELSE 0 END), 0) AS SaltIncomingQtyMT
        FROM dbo.StockTransactions st
        LEFT JOIN dbo.Products p ON p.ProductId = st.ProductId
        WHERE st.TransactionType IN ('PRODUCTION_RECEIPT', 'PURCHASE_RECEIPT')
          AND st.TransactionDate BETWEEN @StartDate AND @EndDate
      `, params),
      executeQuery(`
        SELECT COUNT(*) AS OutgoingLoads,
               ISNULL(SUM(dr.QuantityMT), 0) AS OutgoingQtyMT,
               ISNULL(SUM(CASE WHEN p.Category = 'GYPSUM' THEN dr.QuantityMT ELSE 0 END), 0) AS GypsumOutgoingQtyMT,
               ISNULL(SUM(CASE WHEN p.Category <> 'GYPSUM' THEN dr.QuantityMT ELSE 0 END), 0) AS SaltOutgoingQtyMT,
               ISNULL(SUM(dr.TotalAmount), 0) AS SalesRevenue
        FROM dbo.DispatchRegister dr
        LEFT JOIN dbo.Products p ON p.ProductId = dr.ProductId
        WHERE dr.DeliveryStatus <> 'CANCELLED'
          AND dr.DispatchDate BETWEEN @StartDate AND @EndDate
      `, params),
      executeQuery(`
        SELECT s.Location AS AreaLocation,
               ISNULL(SUM(s.AreaAcres), 0) AS AreaAcres,
               ISNULL(SUM(ISNULL(spAgg.SaltMT, 0)), 0) AS SaltMT
        FROM dbo.Saltpans s
        OUTER APPLY (
          SELECT SUM(sp.ProductionQuantityMT) AS SaltMT
          FROM dbo.SaltProduction sp
          WHERE sp.SaltpanId = s.SaltpanId AND sp.ProductionDate BETWEEN @StartDate AND @EndDate AND sp.Status = 'APPROVED'
        ) spAgg
        WHERE s.IsActive = 1
        GROUP BY s.Location
        ORDER BY SaltMT DESC
      `, params),
      executeQuery(`
        SELECT lp.LocationCode AS AreaLocation, lp.PlotName AS SectionName,
               ISNULL(MAX(prAgg.ProductNames), 'Salt') AS ProductName,
               ISNULL(SUM(ISNULL(s.AreaAcres, 0)), 0) AS AreaAcres,
               ISNULL(SUM(ISNULL(spAgg.SaltMT, 0)), 0) AS SaltMT
        FROM dbo.LocationPlots lp
        LEFT JOIN dbo.Saltpans s ON s.PlotId = lp.PlotId
        OUTER APPLY (
          SELECT SUM(sp.ProductionQuantityMT) AS SaltMT
          FROM dbo.SaltProduction sp
          WHERE sp.SaltpanId = s.SaltpanId AND sp.ProductionDate BETWEEN @StartDate AND @EndDate AND sp.Status = 'APPROVED'
        ) spAgg
        OUTER APPLY (
          SELECT STRING_AGG(CAST(x.ProductName AS NVARCHAR(MAX)), ', ') AS ProductNames
          FROM (
            SELECT DISTINCT pr.ProductName
            FROM dbo.SaltProduction sp2
            INNER JOIN dbo.Products pr ON pr.ProductId = sp2.ProductId
            WHERE sp2.SaltpanId = s.SaltpanId AND sp2.ProductionDate BETWEEN @StartDate AND @EndDate AND sp2.Status = 'APPROVED'
          ) x
        ) prAgg
        WHERE lp.IsActive = 1
        GROUP BY lp.LocationCode, lp.PlotName
        ORDER BY lp.LocationCode, lp.PlotName
      `, params),
      executeQuery(
        productType === 'GYPSUM'
          ? `SELECT
                COALESCE(gp.YearNum, er.YearNum) AS YearNum,
                ISNULL(gp.SaltMT, 0) AS SaltMT,
                ISNULL(er.ExpenseINR, 0) AS ExpenseINR
             FROM (
               SELECT YEAR(g.EntryDate) AS YearNum, SUM(g.CollectedQuantityMT) AS SaltMT
               FROM dbo.GypsumEntries g
               LEFT JOIN dbo.Saltpans s ON s.SaltpanId = g.SaltpanId
               WHERE g.Status = 'APPROVED'
                 AND (@SaltpanId IS NULL OR g.SaltpanId = @SaltpanId)
                 AND (@AreaLocation IS NULL OR s.Location = @AreaLocation)
               GROUP BY YEAR(g.EntryDate)
             ) gp
             FULL OUTER JOIN (
               SELECT YEAR(e.ExpenseDate) AS YearNum, SUM(e.Amount) AS ExpenseINR
               FROM dbo.ExpenseRegister e
               LEFT JOIN dbo.Saltpans s ON s.SaltpanId = e.SaltpanId
               WHERE e.Status = 'APPROVED'
                 AND (@SaltpanId IS NULL OR e.SaltpanId = @SaltpanId)
                 AND (@AreaLocation IS NULL OR s.Location = @AreaLocation)
               GROUP BY YEAR(e.ExpenseDate)
             ) er ON er.YearNum = gp.YearNum
             ORDER BY YearNum`
          : `SELECT
                COALESCE(sp.YearNum, er.YearNum) AS YearNum,
                ISNULL(sp.SaltMT, 0) AS SaltMT,
                ISNULL(er.ExpenseINR, 0) AS ExpenseINR
             FROM (
               SELECT YEAR(p.ProductionDate) AS YearNum, SUM(p.ProductionQuantityMT) AS SaltMT
               FROM dbo.SaltProduction p
               LEFT JOIN dbo.Saltpans s ON s.SaltpanId = p.SaltpanId
               WHERE p.Status = 'APPROVED'
                 AND (@SaltpanId IS NULL OR p.SaltpanId = @SaltpanId)
                 AND (@AreaLocation IS NULL OR s.Location = @AreaLocation)
               GROUP BY YEAR(p.ProductionDate)
             ) sp
             FULL OUTER JOIN (
               SELECT YEAR(e.ExpenseDate) AS YearNum, SUM(e.Amount) AS ExpenseINR
               FROM dbo.ExpenseRegister e
               LEFT JOIN dbo.Saltpans s ON s.SaltpanId = e.SaltpanId
               WHERE e.Status = 'APPROVED'
                 AND (@SaltpanId IS NULL OR e.SaltpanId = @SaltpanId)
                 AND (@AreaLocation IS NULL OR s.Location = @AreaLocation)
               GROUP BY YEAR(e.ExpenseDate)
             ) er ON er.YearNum = sp.YearNum
             ORDER BY YearNum`,
        params
      ),
      executeQuery(`
        SELECT
          ISNULL(SUM(sr.ClosingStockMT), 0) AS TotalStockMT,
          ISNULL(SUM(sr.OpeningStockMT), 0) AS TotalOpeningStockMT,
          ISNULL(SUM(ISNULL(sr.ProductionReceiptsMT, 0) + ISNULL(sr.PurchaseReceiptsMT, 0)), 0) AS TotalStockInMT,
          ISNULL(SUM(ISNULL(sr.DispatchOutMT, 0)), 0) AS TotalStockOutMT,
          ISNULL(SUM(CASE WHEN p.Category = 'SALT' THEN sr.OpeningStockMT ELSE 0 END), 0) AS TotalOpeningSaltStockMT,
          ISNULL(SUM(CASE WHEN p.Category = 'GYPSUM' THEN sr.OpeningStockMT ELSE 0 END), 0) AS TotalOpeningGypsumStockMT,
          ISNULL(SUM(CASE WHEN p.Category = 'SALT' THEN ISNULL(sr.ProductionReceiptsMT, 0) + ISNULL(sr.PurchaseReceiptsMT, 0) ELSE 0 END), 0) AS TotalSaltStockInMT,
          ISNULL(SUM(CASE WHEN p.Category = 'SALT' THEN ISNULL(sr.DispatchOutMT, 0) ELSE 0 END), 0) AS TotalSaltStockOutMT,
          ISNULL(SUM(CASE WHEN p.Category = 'GYPSUM' THEN ISNULL(sr.ProductionReceiptsMT, 0) + ISNULL(sr.PurchaseReceiptsMT, 0) ELSE 0 END), 0) AS TotalGypsumStockInMT,
          ISNULL(SUM(CASE WHEN p.Category = 'GYPSUM' THEN ISNULL(sr.DispatchOutMT, 0) ELSE 0 END), 0) AS TotalGypsumStockOutMT,
          ISNULL(SUM(CASE WHEN p.Category = 'SALT' THEN sr.ClosingStockMT ELSE 0 END), 0) AS TotalSaltStockMT,
          ISNULL(SUM(CASE WHEN p.Category = 'GYPSUM' THEN sr.ClosingStockMT ELSE 0 END), 0) AS TotalGypsumStockMT
        FROM dbo.StockRegister sr
        INNER JOIN dbo.Products p ON p.ProductId = sr.ProductId
        WHERE sr.SaltpanId IS NULL AND p.IsActive = 1
      `),
      executeQuery(`
        SELECT
          m.MachineId,
          m.MachineCode,
          m.MachineName,
          m.MachineType,
          m.Location,
          m.TotalCount,
          m.IsActive,
          m.MaintenanceStatus,
          m.NextMaintenanceDueDate,
          latest.EntryDate AS LatestEntryDate,
          ISNULL(latest.InUseCount, 0) AS WorkingCount,
          ISNULL(latest.NotInUseCount, 0) AS NotInUseCount,
          ISNULL(latest.IssueNotWorkingCount, 0) AS IssueNotWorkingCount,
          latest.IssueDetails,
          ISNULL(latest.GivenForRepairCount, 0) AS GivenForRepairCount,
          ISNULL(latest.RepairCost, 0) AS LatestRepairCost,
          ISNULL(latest.RepairStatus, 'NONE') AS RepairStatus,
          latest.VendorOrTechnician,
          latest.EnteredByName,
          ISNULL(agg.CumulativeRepairCost, 0) AS CumulativeRepairCost
        FROM dbo.Machines m
        OUTER APPLY (
          SELECT TOP 1 l.*, u.FullName AS EnteredByName
          FROM dbo.MachineDailyStatusLogs l
          LEFT JOIN dbo.Users u ON u.UserId = l.EnteredBy
          WHERE l.MachineId = m.MachineId
          ORDER BY l.EntryDate DESC, l.StatusLogId DESC
        ) latest
        OUTER APPLY (
          SELECT ISNULL(SUM(l2.RepairCost), 0) AS CumulativeRepairCost
          FROM dbo.MachineDailyStatusLogs l2
          WHERE l2.MachineId = m.MachineId
        ) agg
        ORDER BY m.IsActive DESC, m.MachineName ASC
      `),
      executeQuery(`
        IF OBJECT_ID('dbo.MachineTypes', 'U') IS NOT NULL
        BEGIN
          SELECT mt.MachineTypeId, mt.TypeCode, mt.TypeName, mt.SubstituteCount, mt.Description,
                 (SELECT COUNT(*)
                  FROM dbo.Machines m
                  WHERE m.IsActive = 1
                    AND (UPPER(m.MachineType) = UPPER(mt.TypeCode)
                         OR LOWER(m.MachineName) LIKE '%' + LOWER(mt.TypeName) + '%')) AS MachineCount,
                 (SELECT ISNULL(SUM(m.TotalCount), 0)
                  FROM dbo.Machines m
                  WHERE m.IsActive = 1
                    AND (UPPER(m.MachineType) = UPPER(mt.TypeCode)
                         OR LOWER(m.MachineName) LIKE '%' + LOWER(mt.TypeName) + '%')) AS TotalUnits
          FROM dbo.MachineTypes mt
          WHERE mt.IsActive = 1
          ORDER BY mt.TypeName ASC
        END
        ELSE
        BEGIN
          SELECT TOP 0
            CAST(NULL AS INT) AS MachineTypeId,
            CAST(NULL AS NVARCHAR(60)) AS TypeCode,
            CAST(NULL AS NVARCHAR(120)) AS TypeName,
            CAST(0 AS INT) AS SubstituteCount,
            CAST(NULL AS NVARCHAR(300)) AS Description,
            CAST(0 AS INT) AS MachineCount,
            CAST(0 AS INT) AS TotalUnits
        END
      `),
      executeQuery(`
        SELECT TOP 20 w.*, s.PanNumber, s.PanName, COALESCE(w.Location, s.Location) AS AreaLocation,
               ru.FullName AS RequestedByName
        FROM dbo.WorkerPermissionRequests w
        LEFT JOIN dbo.Saltpans s ON s.SaltpanId = w.SaltpanId
        INNER JOIN dbo.Users ru ON ru.UserId = w.RequestedBy
        WHERE w.Status = 'PENDING'
        ORDER BY w.RequestDate DESC, w.RequestId DESC
      `),
      executeQuery(`
        IF OBJECT_ID('dbo.PanPipeInspections', 'U') IS NOT NULL
        BEGIN
          SELECT TOP 25 p.*, s.PanNumber, s.PanName, s.Location, u.FullName AS UploadedByName
          FROM dbo.PanPipeInspections p
          INNER JOIN dbo.Saltpans s ON s.SaltpanId = p.SaltpanId
          INNER JOIN dbo.Users u ON u.UserId = p.UploadedBy
          ORDER BY p.InspectionDate DESC, p.InspectionId DESC
        END
        ELSE SELECT TOP 0 CAST(NULL AS INT) AS InspectionId
      `),
    ]);

    const mdPipeInspections = await enrichPipeInspectionsWithS3Photos(mdPipeInspectionsRes.recordset || []);

    const k = kpiRes.recordset[0];
    const productionCostPerMT = calculateCostPerMT(k.OperatingExpenses, k.MonthlySaltProductionMT);

    const allMachineRows = machineRowsRes.recordset || [];
    const substituteTypes = machineTypesRes.recordset || [];
    const machineRows = allMachineRows.map((r) => {
      const totalUnits = Number(r.TotalCount || 0);
      const notWorkingTotal =
        Number(r.NotInUseCount || 0) +
        Number(r.IssueNotWorkingCount || 0) +
        Number(r.GivenForRepairCount || 0);
      const isActiveRow = Boolean(r.IsActive);
      const activeUnits = isActiveRow
        ? (r.LatestEntryDate ? Number(r.WorkingCount || 0) : Math.max(0, totalUnits - notWorkingTotal))
        : 0;
      const notActiveUnits = isActiveRow
        ? (r.LatestEntryDate ? notWorkingTotal : 0)
        : totalUnits;
      return {
        ...r,
        ActiveUnits: activeUnits,
        NotActiveUnits: notActiveUnits,
      };
    });

    const machineTotals = machineRows.reduce(
      (acc, r) => {
        if (r.IsActive) {
          acc.TotalMachineTypes += 1;
          acc.TotalMachines += Number(r.TotalCount || 0);
          acc.ActiveMachineRecords += 1;
          acc.TotalActiveMachineUnits += Number(r.TotalCount || 0);
        } else {
          acc.InactiveMachineRecords += 1;
          acc.TotalInactiveMachineUnits += Number(r.TotalCount || 0);
        }
        acc.WorkingMachines += Number(r.WorkingCount || 0);
        acc.NotInUseMachines += Number(r.NotInUseCount || 0);
        acc.IssueNotWorkingMachines += Number(r.IssueNotWorkingCount || 0);
        acc.RepairMachines += Number(r.GivenForRepairCount || 0);
        acc.ActiveOperationalMachines += Number(r.ActiveUnits || 0);
        acc.NotActiveOperationalMachines += Number(r.NotActiveUnits || 0);
        acc.TotalMachineRepairCost += Number(r.CumulativeRepairCost || 0);
        return acc;
      },
      {
        TotalMachineTypes: 0,
        TotalMachines: 0,
        ActiveMachineRecords: 0,
        InactiveMachineRecords: 0,
        TotalActiveMachineUnits: 0,
        TotalInactiveMachineUnits: 0,
        ActiveOperationalMachines: 0,
        NotActiveOperationalMachines: 0,
        WorkingMachines: 0,
        NotInUseMachines: 0,
        IssueNotWorkingMachines: 0,
        RepairMachines: 0,
        TotalMachineRepairCost: 0,
        SubstituteTypesCount: substituteTypes.length,
        TotalSubstituteMachines: substituteTypes.reduce((sum, t) => sum + Number(t.SubstituteCount || 0), 0),
        ZeroSubstituteTypesCount: substituteTypes.filter((t) => Number(t.SubstituteCount || 0) === 0).length,
      }
    );
    const stockSummary = saltStockRes.recordset[0] || {};
    const totalSaltStockMT = Number(stockSummary.TotalSaltStockMT || 0);
    const totalGypsumStockMT = Number(stockSummary.TotalGypsumStockMT || 0);
    const totalStockMT = Number(stockSummary.TotalStockMT || 0);
    const totalOpeningStockMT = Number(stockSummary.TotalOpeningStockMT || 0);
    const totalStockInMT = Number(stockSummary.TotalStockInMT || 0);
    const totalStockOutMT = Number(stockSummary.TotalStockOutMT || 0);
    const totalOpeningSaltStockMT = Number(stockSummary.TotalOpeningSaltStockMT || 0);
    const totalOpeningGypsumStockMT = Number(stockSummary.TotalOpeningGypsumStockMT || 0);
    const totalSaltStockInMT = Number(stockSummary.TotalSaltStockInMT || 0);
    const totalSaltStockOutMT = Number(stockSummary.TotalSaltStockOutMT || 0);
    const totalGypsumStockInMT = Number(stockSummary.TotalGypsumStockInMT || 0);
    const totalGypsumStockOutMT = Number(stockSummary.TotalGypsumStockOutMT || 0);

    const ps = panStatsRes.recordset[0] || {};
    const cfgMap = Object.fromEntries(settingsRes.recordset.map((r) => [r.SettingKey, Number(r.SettingValue)]));
    const loadInCostPerMT = Number.isFinite(cfgMap.MD_LOAD_IN_COST_PER_MT) ? cfgMap.MD_LOAD_IN_COST_PER_MT : 10000;
    const loadOutCostPerMT = Number.isFinite(cfgMap.MD_LOAD_OUT_COST_PER_MT) ? cfgMap.MD_LOAD_OUT_COST_PER_MT : 10000;
    const gypsumLoadInCostPerMT = Number.isFinite(cfgMap.GYPSUM_LOAD_IN_COST_PER_MT) ? cfgMap.GYPSUM_LOAD_IN_COST_PER_MT : 1000;
    const gypsumLoadOutCostPerMT = Number.isFinite(cfgMap.GYPSUM_LOAD_OUT_COST_PER_MT) ? cfgMap.GYPSUM_LOAD_OUT_COST_PER_MT : 1000;

    const inStats = loadInRes.recordset[0] || { IncomingLoads: 0, IncomingQtyMT: 0, GypsumIncomingQtyMT: 0, SaltIncomingQtyMT: 0 };
    const outStats = loadOutRes.recordset[0] || { OutgoingLoads: 0, OutgoingQtyMT: 0, GypsumOutgoingQtyMT: 0, SaltOutgoingQtyMT: 0, SalesRevenue: 0 };

    const incomingQty = Number(inStats.IncomingQtyMT || 0);
    const outgoingQty = Number(outStats.OutgoingQtyMT || 0);
    const incomingCost = round(incomingQty * loadInCostPerMT, 2);
    const outgoingCost = round(outgoingQty * loadOutCostPerMT, 2);
    const openingStockCost = round(totalOpeningStockMT * loadInCostPerMT, 2);
    const totalStockCost = round(totalStockMT * loadInCostPerMT, 2);
    const totalMdCost = round(incomingCost + outgoingCost + openingStockCost, 2);

    const gypsumIncomingQty = Number(inStats.GypsumIncomingQtyMT || 0);
    const gypsumOutgoingQty = Number(outStats.GypsumOutgoingQtyMT || 0);
    const gypsumIncomingCost = round(gypsumIncomingQty * gypsumLoadInCostPerMT, 2);
    const gypsumOutgoingCost = round(gypsumOutgoingQty * gypsumLoadOutCostPerMT, 2);
    const gypsumOpeningStockCostVal = round(totalOpeningGypsumStockMT * gypsumLoadInCostPerMT, 2);
    const gypsumTotalMdCost = round(gypsumIncomingCost + gypsumOutgoingCost + gypsumOpeningStockCostVal, 2);

    const totalAcres = Number(ps.TotalAcres || 0);
    const totalSaltMT = Number(k.MonthlySaltProductionMT || 0);
    const avgProductionPerAcre = totalAcres > 0 ? round(totalSaltMT / totalAcres, 3) : 0;
    const productionValue = round(totalSaltMT * loadInCostPerMT, 2);
    const salesRevenue = Number(outStats.SalesRevenue || 0);
    const operatingExpenses = Number(k.OperatingExpenses || 0);
    const overallRevenue = round(salesRevenue, 2);
    const netProfitLoss = round(overallRevenue - operatingExpenses - totalMdCost, 2);

    const activeProdMT = round(ps.ActivePanProductionMT || 0, 3);
    const inactiveProdMT = round(ps.InactivePanProductionMT || 0, 3);
    const activeProdMoney = round(activeProdMT * loadInCostPerMT, 2);
    const inactiveProdMoney = round(inactiveProdMT * loadInCostPerMT, 2);
    const activeOldMT = round(ps.ActiveOldProductionMT || 0, 3);
    const activeNewMT = round(ps.ActiveNewProductionMT || 0, 3);
    const activeShortageMT = round(Math.max(0, activeOldMT - activeNewMT), 3);
    const activeVarianceMT = round(activeNewMT - activeOldMT, 3);

    const pendingWorkflowApprovals = Number(k.PendingWorkflowApprovals || 0);
    const pendingWorkerPermissions = Number(k.PendingWorkerPermissions || 0);
    const pendingPanReviews = Number(k.PendingPanReviews || 0);
    const totalPendingApprovals = pendingWorkflowApprovals + pendingWorkerPermissions + pendingPanReviews;

    // Build continuous last-6-month histogram bins + yearly histogram bins with Salt (MT) & Cost (INR)
    const todayDate = new Date(`${today}T00:00:00Z`);
    const last6Months = [];
    for (let i = 5; i >= 0; i -= 1) {
      const d = new Date(Date.UTC(todayDate.getUTCFullYear(), todayDate.getUTCMonth() - i, 1));
      last6Months.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`);
    }
    const monthlyDbMap = Object.fromEntries((monthlyComparison.recordset || []).map((r) => [r.MonthKey, r]));
    const monthlyHistogram = last6Months.map((mk) => {
      const row = monthlyDbMap[mk] || {};
      const saltMT = round(Number(row.SaltMT || 0), 3);
      const expenseINR = round(Number(row.ExpenseINR || 0), 2);
      const productionCostINR = round(saltMT * loadInCostPerMT, 2);
      return {
        MonthKey: mk,
        SaltMT: saltMT,
        ExpenseINR: expenseINR,
        ProductionCostINR: productionCostINR,
        CostAmount: round(productionCostINR + expenseINR, 2),
      };
    });

    const currentYear = todayDate.getUTCFullYear();
    const yearlyDbRows = yearlyProdRes.recordset || [];
    const yearlyBaseRows = yearlyDbRows.length > 0 ? yearlyDbRows : [{ YearNum: currentYear, SaltMT: 0, ExpenseINR: 0 }];
    const yearlyHistogram = yearlyBaseRows.map((row) => {
      const saltMT = round(Number(row.SaltMT || 0), 3);
      const expenseINR = round(Number(row.ExpenseINR || 0), 2);
      const productionCostINR = round(saltMT * loadInCostPerMT, 2);
      return {
        YearNum: String(row.YearNum),
        SaltMT: saltMT,
        ExpenseINR: expenseINR,
        ProductionCostINR: productionCostINR,
        CostAmount: round(productionCostINR + expenseINR, 2),
      };
    });

    res.json({
      success: true,
      data: {
        filters: { startDate, endDate, saltpanId, productId, supervisorId, status },
        kpis: {
          ...k,
          PendingApprovals: totalPendingApprovals,
          PendingWorkflowApprovals: pendingWorkflowApprovals,
          PendingWorkerPermissions: pendingWorkerPermissions,
          PendingPanReviews: pendingPanReviews,
          ProductionCostPerMT: productionCostPerMT,
          TotalAreas: ps.TotalAreas || 0,
          TotalAcres: round(totalAcres, 2),
          TotalPatthy: ps.TotalPatthy || 0,
          ActivePatthy: ps.ActivePatthy || 0,
          InactivePatthy: ps.InactivePatthy || 0,
          TotalTheppam: ps.TotalTheppam || 0,
          ActiveTheppam: ps.ActiveTheppam || 0,
          InactiveTheppam: ps.InactiveTheppam || 0,
          TotalSaltProductionMT: round(totalSaltMT, 3),
          DirtyPipesCount: mdPipeInspections.filter((p) => p.AiStatus === 'DIRTY').length,
          MonthlyPipeInspectionsCount: mdPipeInspections.length,
          ActivePanProductionMT: activeProdMT,
          ActivePanProductionMoney: activeProdMoney,
          InactivePanProductionMT: inactiveProdMT,
          InactivePanProductionMoney: inactiveProdMoney,
          ActiveOldProductionMT: activeOldMT,
          ActiveNewProductionMT: activeNewMT,
          ActiveProductionShortageMT: activeShortageMT,
          ActiveProductionVarianceMT: activeVarianceMT,
          SalaryOldBalance: salarySummary.oldBalance,
          TodayWagesEarned: salarySummary.todayWagesEarned,
          TodaySalarySent: salarySummary.todaySalarySent,
          SalaryNewPendingBalance: salarySummary.newBalance,
          TotalCumulativeWages: salarySummary.totalCumulativeWages,
          TotalCumulativeSalarySent: salarySummary.totalCumulativeSalarySent,
          AvgProductionPerAcre: avgProductionPerAcre,
          LoadInCostPerMT: loadInCostPerMT,
          LoadOutCostPerMT: loadOutCostPerMT,
          GypsumLoadInCostPerMT: gypsumLoadInCostPerMT,
          GypsumLoadOutCostPerMT: gypsumLoadOutCostPerMT,
          IncomingLoads: inStats.IncomingLoads || 0,
          IncomingQtyMT: round(incomingQty, 3),
          IncomingMDUnits: round(incomingQty, 3),
          IncomingCost: incomingCost,
          OutgoingLoads: outStats.OutgoingLoads || 0,
          OutgoingQtyMT: round(outgoingQty, 3),
          OutgoingMDUnits: round(outgoingQty, 3),
          OutgoingCost: outgoingCost,
          TotalMDCost: totalMdCost,
          GypsumIncomingQtyMT: round(gypsumIncomingQty, 3),
          GypsumIncomingCost: gypsumIncomingCost,
          GypsumOutgoingQtyMT: round(gypsumOutgoingQty, 3),
          GypsumOutgoingCost: gypsumOutgoingCost,
          GypsumTotalMDCost: gypsumTotalMdCost,
          ProductionValue: productionValue,
          SalesRevenue: salesRevenue,
          OverallRevenue: overallRevenue,
          NetProfitLoss: netProfitLoss,
          TotalSaltStockMT: round(totalSaltStockMT, 3),
          TotalSaltStockInMT: round(totalSaltStockInMT, 3),
          TotalSaltStockOutMT: round(totalSaltStockOutMT, 3),
          SaltOpeningStockCost: round(totalOpeningSaltStockMT * loadInCostPerMT, 2),
          SaltStockCost: round(totalSaltStockMT * loadInCostPerMT, 2),
          TotalGypsumStockMT: round(totalGypsumStockMT, 3),
          TotalGypsumStockInMT: round(totalGypsumStockInMT, 3),
          TotalGypsumStockOutMT: round(totalGypsumStockOutMT, 3),
          GypsumOpeningStockCost: round(totalOpeningGypsumStockMT * gypsumLoadInCostPerMT, 2),
          GypsumStockCost: round(totalGypsumStockMT * gypsumLoadInCostPerMT, 2),
          TotalStockMT: round(totalStockMT, 3),
          TotalStockInMT: round(totalStockInMT, 3),
          TotalStockOutMT: round(totalStockOutMT, 3),
          TotalStockCost: totalStockCost,
          TopSaltProductionDetails: (sectionProdRes.recordset || []).filter((s) => Number(s.SaltMT || 0) > 0),
          TopSaltProductionLine: (() => {
            const topSec = (sectionProdRes.recordset || []).reduce(
              (best, cur) => (Number(cur.SaltMT || 0) > Number(best?.SaltMT ?? -1) ? cur : best),
              sectionProdRes.recordset?.[0] || null
            );
            return topSec
              ? `Area: ${topSec.AreaLocation}, Plot: ${topSec.SectionName}, Product: ${topSec.ProductName || 'Salt'}, MT: ${Math.round(Number(topSec.SaltMT || 0))}`
              : `Area: All, Plot: All, Product: Salt, MT: ${Math.round(Number(totalSaltMT || 0))}`;
          })(),
          TotalOpeningStockMT: round(totalOpeningStockMT, 3),
          TotalOpeningSaltStockMT: round(totalOpeningSaltStockMT, 3),
          TotalOpeningGypsumStockMT: round(totalOpeningGypsumStockMT, 3),
          OpeningStockCost: openingStockCost,
          ...machineTotals,
        },
        charts: {
          dailySaltTrend: dailySaltTrend.recordset,
          monthlyComparison: monthlyHistogram,
          yearlyProduction: yearlyHistogram,
          panComparison: panComparisonRes.recordset,
          gypsumTrend: gypsumTrend.recordset,
          waterUtilization: waterUtilRes.recordset,
          densityTrends: densityTrend.recordset,
          labourExpenses: labourExpenses.recordset,
          operatingExpensesByCategory: expensesByCategory.recordset,
          stockAndDispatch: stockVsDispatch.recordset,
          targetVsActual: panComparisonRes.recordset.map((p) => ({
            PanNumber: p.PanNumber,
            ActualMT: round(p.SaltProducedMT, 2),
            TargetMT: round(p.MonthlySaltTargetMT, 2),
            AchievementPct: p.TargetAchievementPct,
          })),
        },
        tables: {
          saltpanPerformance: panComparisonRes.recordset,
          areaWiseProduction: areaProdRes.recordset.map((a) => ({
            ...a,
            ProductionPerAcre: Number(a.AreaAcres) > 0 ? round(Number(a.SaltMT) / Number(a.AreaAcres), 3) : 0,
          })),
          sectionWiseProduction: sectionProdRes.recordset.map((s) => ({
            ...s,
            ProductionPerAcre: Number(s.AreaAcres) > 0 ? round(Number(s.SaltMT) / Number(s.AreaAcres), 3) : 0,
          })),
          recentDailyReports: recentDailyReports.recordset,
          pendingApprovals: pendingApprovalsList.recordset,
          pendingWorkerPermissions: workerPermPendingRes.recordset,
          pipeInspections: mdPipeInspections,
          machineryBreakdowns: breakdownsList.recordset,
          machineStatus: machineRows,
          substituteMachinery: substituteTypes,
          lowStockAlerts: lowStockAlerts.recordset,
          operationalExceptions: operationalExceptions.recordset,
        },
      },
    });
  } catch (err) {
    next(err);
  }
}

async function updateMdCostConfig(req, res, next) {
  try {
    const loadInCost = Number(req.body.loadInCostPerMT ?? 10000);
    const loadOutCost = Number(req.body.loadOutCostPerMT ?? 10000);
    const gypsumLoadInCost = Number(req.body.gypsumLoadInCostPerMT ?? 1000);
    const gypsumLoadOutCost = Number(req.body.gypsumLoadOutCostPerMT ?? 1000);
    const pairs = [
      ['MD_LOAD_IN_COST_PER_MT', String(loadInCost), 'MD Load In cost per MT unit (INR)'],
      ['MD_LOAD_OUT_COST_PER_MT', String(loadOutCost), 'MD Load Out cost per MT unit (INR)'],
      ['GYPSUM_LOAD_IN_COST_PER_MT', String(gypsumLoadInCost), 'Gypsum Load In cost per MT unit (INR)'],
      ['GYPSUM_LOAD_OUT_COST_PER_MT', String(gypsumLoadOutCost), 'Gypsum Load Out cost per MT unit (INR)'],
    ];
    for (const [k, v, desc] of pairs) {
      await executeQuery(
        `MERGE dbo.ReportSettings AS tgt
         USING (SELECT @Key AS SettingKey) AS src ON tgt.SettingKey = src.SettingKey
         WHEN MATCHED THEN UPDATE SET SettingValue = @Val, UpdatedBy = @UserId, UpdatedAt = SYSUTCDATETIME()
         WHEN NOT MATCHED THEN INSERT (SettingKey, SettingValue, SettingGroup, Description, UpdatedBy)
           VALUES (@Key, @Val, 'MD_COST', @Desc, @UserId);`,
        [
          { name: 'Key', type: sql.NVarChar(100), value: k },
          { name: 'Val', type: sql.NVarChar(100), value: v },
          { name: 'Desc', type: sql.NVarChar(300), value: desc },
          { name: 'UserId', type: sql.Int, value: req.user.userId },
        ]
      );
    }
    res.json({ success: true, message: 'MD cost configuration saved', data: { loadInCostPerMT: loadInCost, loadOutCostPerMT: loadOutCost, gypsumLoadInCostPerMT: gypsumLoadInCost, gypsumLoadOutCostPerMT: gypsumLoadOutCost } });
  } catch (err) {
    next(err);
  }
}

async function addMdArea(req, res, next) {
  try {
    const areaName = String(req.body.areaName || '').trim();
    const acres = Number(req.body.acres || 1);
    if (!areaName) return res.status(400).json({ success: false, message: 'areaName is required' });
    const hectares = Number((acres * 0.404686).toFixed(4));
    const panNumber = `${areaName.replace(/[^A-Za-z0-9]+/g, '').toUpperCase().slice(0, 14)}-AREA-${Date.now().toString().slice(-4)}`;

    const panRes = await executeQuery(
      `INSERT INTO dbo.Saltpans (PanNumber, PanName, AreaAcres, AreaHectares, PanType, CapacityKL, Location, PanCategory, Status, OpeningDate, IsActive)
       OUTPUT INSERTED.SaltpanId
       VALUES (@PanNumber, @PanName, @Acres, @Hectares, 'COMBINED', @Cap, @Loc, 'PLOT_MASTER', 'ACTIVE', '2020-01-01', 1)`,
      [
        { name: 'PanNumber', type: sql.NVarChar(30), value: panNumber },
        { name: 'PanName', type: sql.NVarChar(120), value: `${areaName} - Main` },
        { name: 'Acres', type: sql.Decimal(12, 4), value: acres },
        { name: 'Hectares', type: sql.Decimal(12, 4), value: hectares },
        { name: 'Cap', type: sql.Decimal(14, 2), value: acres * 1000 },
        { name: 'Loc', type: sql.NVarChar(150), value: areaName },
      ]
    );
    const saltpanId = panRes.recordset[0].SaltpanId;

    await executeQuery(
      `INSERT INTO dbo.LocationPlots (LocationCode, LocationName, PlotName, PlotOrder, AreaType, PatthyCount, TheppamCount, SaltpanId, IsActive)
       VALUES (@Loc, @Loc, 'Main Plot', 1, 'PATTHY_AND_THEPPAM', 0, 0, @SaltpanId, 1)`,
      [
        { name: 'Loc', type: sql.NVarChar(40), value: areaName.slice(0, 40) },
        { name: 'SaltpanId', type: sql.Int, value: saltpanId },
      ]
    );

    res.status(201).json({ success: true, message: `Area "${areaName}" added (${acres} acres)` });
  } catch (err) {
    next(err);
  }
}

async function addMdAcres(req, res, next) {
  try {
    const saltpanId = Number(req.body.saltpanId);
    const addAcres = Number(req.body.acres || 0);
    if (!saltpanId || addAcres <= 0) {
      return res.status(400).json({ success: false, message: 'Valid saltpanId and positive acres required' });
    }
    const addHectares = Number((addAcres * 0.404686).toFixed(4));
    await executeQuery(
      `UPDATE dbo.Saltpans
       SET AreaAcres = AreaAcres + @Acres,
           AreaHectares = AreaHectares + @Hectares,
           UpdatedAt = SYSUTCDATETIME()
       WHERE SaltpanId = @SaltpanId`,
      [
        { name: 'SaltpanId', type: sql.Int, value: saltpanId },
        { name: 'Acres', type: sql.Decimal(12, 4), value: addAcres },
        { name: 'Hectares', type: sql.Decimal(12, 4), value: addHectares },
      ]
    );
    res.json({ success: true, message: `Added ${addAcres} acres` });
  } catch (err) {
    next(err);
  }
}

async function getTodayWorkChecklist(req, res, next) {
  try {
    const role = req.user?.role;
    const today = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.today || ''))
      ? String(req.query.today)
      : (() => {
          const d = new Date();
          return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        })();

    const settingsRes = await executeQuery(`
      SELECT SettingKey, SettingValue FROM dbo.ReportSettings
      WHERE SettingKey IN ('SALT_HARVESTING_PERIOD_DAYS', 'GYPSUM_TAKEN_PERIOD_DAYS')
    `);
    const sMap = Object.fromEntries((settingsRes.recordset || []).map((r) => [r.SettingKey, parseInt(r.SettingValue, 10)]));
    const saltPeriodDays = Number.isFinite(sMap.SALT_HARVESTING_PERIOD_DAYS) && sMap.SALT_HARVESTING_PERIOD_DAYS > 0 ? sMap.SALT_HARVESTING_PERIOD_DAYS : 15;
    const gypsumPeriodDays = Number.isFinite(sMap.GYPSUM_TAKEN_PERIOD_DAYS) && sMap.GYPSUM_TAKEN_PERIOD_DAYS > 0 ? sMap.GYPSUM_TAKEN_PERIOD_DAYS : 700;

    const assignedIds = (req.user?.assignedSaltpanIds || []).map(Number).filter(Boolean);
    const dueScopeClause = role === 'SUPERVISOR'
      ? (assignedIds.length > 0 ? `AND s.SaltpanId IN (${assignedIds.join(',')})` : 'AND 1 = 0')
      : '';

    const [saltDueRes, gypsumDueRes] = await Promise.all([
      executeQuery(
        `SELECT s.SaltpanId, s.PanNumber, s.PanName, COALESCE(lp.LocationCode, s.Location) AS Location,
                s.PanCategory, lp.PlotName,
                COALESCE(
                  CASE WHEN s.LastSaltHarvestDate IS NOT NULL THEN DATEADD(DAY, @SaltDays, s.LastSaltHarvestDate) END,
                  s.NextSaltHarvestDueDate,
                  s.ExpectedHarvestDate,
                  CASE WHEN s.WaterSuppliedDate IS NOT NULL THEN DATEADD(DAY, @SaltDays, s.WaterSuppliedDate) END,
                  CASE WHEN s.OpeningDate IS NOT NULL THEN DATEADD(DAY, @SaltDays, s.OpeningDate) END
                ) AS DueDate
         FROM dbo.Saltpans s
         INNER JOIN dbo.LocationPlots lp ON lp.PlotId = s.PlotId AND lp.IsActive = 1
         WHERE s.IsActive = 1 AND ISNULL(s.Status, 'ACTIVE') <> 'INACTIVE'
           AND s.PanCategory = 'PATTHY'
           AND COALESCE(
             CASE WHEN s.LastSaltHarvestDate IS NOT NULL THEN DATEADD(DAY, @SaltDays, s.LastSaltHarvestDate) END,
             s.NextSaltHarvestDueDate,
             s.ExpectedHarvestDate,
             CASE WHEN s.WaterSuppliedDate IS NOT NULL THEN DATEADD(DAY, @SaltDays, s.WaterSuppliedDate) END,
             CASE WHEN s.OpeningDate IS NOT NULL THEN DATEADD(DAY, @SaltDays, s.OpeningDate) END
           ) = @Today ${dueScopeClause}
         ORDER BY COALESCE(lp.LocationCode, s.Location), lp.PlotName, s.PanNumber`,
        [
          { name: 'Today', type: sql.Date, value: today },
          { name: 'SaltDays', type: sql.Int, value: saltPeriodDays },
        ]
      ).catch(() => ({ recordset: [] })),
      executeQuery(
        `SELECT s.SaltpanId, s.PanNumber, s.PanName, COALESCE(lp.LocationCode, s.Location) AS Location,
                s.PanCategory, lp.PlotName,
                COALESCE(
                  CASE WHEN s.LastSaltHarvestDate IS NOT NULL THEN DATEADD(DAY, @GypsumDays, s.LastSaltHarvestDate) END,
                  s.NextSaltHarvestDueDate,
                  s.ExpectedHarvestDate,
                  CASE WHEN s.WaterSuppliedDate IS NOT NULL THEN DATEADD(DAY, @GypsumDays, s.WaterSuppliedDate) END,
                  CASE WHEN s.OpeningDate IS NOT NULL THEN DATEADD(DAY, @GypsumDays, s.OpeningDate) END
                ) AS DueDate
         FROM dbo.Saltpans s
         INNER JOIN dbo.LocationPlots lp ON lp.PlotId = s.PlotId AND lp.IsActive = 1
         WHERE s.IsActive = 1 AND ISNULL(s.Status, 'ACTIVE') <> 'INACTIVE'
           AND s.PanCategory = 'THEPPAM'
           AND COALESCE(
             CASE WHEN s.LastSaltHarvestDate IS NOT NULL THEN DATEADD(DAY, @GypsumDays, s.LastSaltHarvestDate) END,
             s.NextSaltHarvestDueDate,
             s.ExpectedHarvestDate,
             CASE WHEN s.WaterSuppliedDate IS NOT NULL THEN DATEADD(DAY, @GypsumDays, s.WaterSuppliedDate) END,
             CASE WHEN s.OpeningDate IS NOT NULL THEN DATEADD(DAY, @GypsumDays, s.OpeningDate) END
           ) = @Today ${dueScopeClause}
         ORDER BY COALESCE(lp.LocationCode, s.Location), lp.PlotName, s.PanNumber`,
        [
          { name: 'Today', type: sql.Date, value: today },
          { name: 'GypsumDays', type: sql.Int, value: gypsumPeriodDays },
        ]
      ).catch(() => ({ recordset: [] })),
    ]);

    const saltDueToday = saltDueRes.recordset || [];
    const gypsumDueToday = gypsumDueRes.recordset || [];

    if (role === 'SUPERVISOR') {
      const panFilter = assignedIds.length > 0
        ? `AND (s.SaltpanId IN (${assignedIds.join(',')}) OR s.PlotId IN (SELECT DISTINCT PlotId FROM dbo.Saltpans WHERE SaltpanId IN (${assignedIds.join(',')}) AND PlotId IS NOT NULL))`
        : 'AND 1 = 0';

      const rowsRes = await executeQuery(
        `SELECT s.SaltpanId, s.PanNumber, s.PanName, COALESCE(lp.LocationCode, s.Location) AS Location, s.PanCategory, lp.PlotName,
                e.PanEntryId, e.HarvestedSaltMT, e.GypsumCollectedMT, e.CurrentDegree,
                e.WaterLevelCm, e.CompletedVerticalLines, e.CompletedHorizontalLines,
                ie.PanEntryId AS IntervalEntryId, ie.PanWidthM, ie.PanHeightM
         FROM dbo.Saltpans s
         INNER JOIN dbo.LocationPlots lp ON lp.PlotId = s.PlotId AND lp.IsActive = 1
         OUTER APPLY (
           SELECT TOP 1 * FROM dbo.PanDailyEntries e1
           WHERE e1.SaltpanId = s.SaltpanId AND e1.EntryDate = @Today AND e1.EntryType = 'DAILY' AND e1.IsDraft = 0
           ORDER BY e1.CreatedAt DESC
         ) e
         OUTER APPLY (
           SELECT TOP 1 * FROM dbo.PanDailyEntries e2
           WHERE e2.SaltpanId = s.SaltpanId AND e2.EntryDate = @Today AND e2.EntryType = 'INTERVAL' AND e2.IsDraft = 0
           ORDER BY e2.CreatedAt DESC
         ) ie
         WHERE s.IsActive = 1 AND s.PanCategory IN ('PATTHY', 'THEPPAM') ${panFilter}
         ORDER BY COALESCE(lp.LocationCode, s.Location), lp.PlotName, s.PanCategory, s.SaltpanId`,
        [{ name: 'Today', type: sql.Date, value: today }]
      );

      const items = rowsRes.recordset.map((r) => ({
        saltpanId: r.SaltpanId,
        area: r.Location || '-',
        plot: r.PlotName || '-',
        panNumber: r.PanNumber,
        panName: r.PanName,
        category: r.PanCategory,
        dailyDone: Boolean(r.PanEntryId),
        saltMT: r.HarvestedSaltMT,
        gypsumMT: r.GypsumCollectedMT,
        density: r.CurrentDegree,
        waterLevel: r.WaterLevelCm,
        linesDone: r.PanCategory === 'THEPPAM' || (r.CompletedVerticalLines != null && r.CompletedHorizontalLines != null),
        intervalDone: Boolean(r.IntervalEntryId),
      }));
      return res.json({ success: true, data: { role, date: today, items, saltDueToday, gypsumDueToday } });
    }

    if (role === 'MANAGER' || role === 'PA') {
      const supRes = await executeQuery(
        `SELECT u.UserId, u.FullName,
                COUNT(DISTINCT e.PanEntryId) AS EntriesToday,
                SUM(CASE WHEN e.ValidationStatus IN ('CRITICAL', 'OUT OF RANGE', 'BELOW TARGET', 'ABOVE TARGET', 'INVALID') THEN 1 ELSE 0 END) AS InvalidToday,
                ISNULL(SUM(ISNULL(e.HarvestedSaltMT, 0)), 0) AS SaltTodayMT,
                ISNULL(SUM(ISNULL(e.GypsumCollectedMT, 0)), 0) AS GypsumTodayMT
         FROM dbo.Users u
         INNER JOIN dbo.Roles r ON r.RoleId = u.RoleId AND r.RoleName = 'SUPERVISOR'
         LEFT JOIN dbo.PanDailyEntries e ON e.SupervisorId = u.UserId AND e.EntryDate = @Today AND e.IsDraft = 0
         WHERE u.IsActive = 1
         GROUP BY u.UserId, u.FullName
         ORDER BY u.FullName`,
        [{ name: 'Today', type: sql.Date, value: today }]
      );
      return res.json({ success: true, data: { role, date: today, items: supRes.recordset, saltDueToday, gypsumDueToday } });
    }

    // MD: important today's work summary + due harvesting lists
    const mdRes = await executeQuery(
      `SELECT
         (SELECT COUNT(*) FROM dbo.PanDailyEntries WHERE CAST(EntryDate AS DATE) = @Today AND IsDraft = 0) AS DailyPanEntriesToday,
         (SELECT COUNT(*) FROM dbo.PanDailyEntries WHERE CAST(EntryDate AS DATE) = @Today AND IsDraft = 0 AND ValidationStatus IN ('CRITICAL', 'OUT OF RANGE', 'BELOW TARGET', 'ABOVE TARGET', 'INVALID')) AS NoticeEntriesToday,
         (SELECT ISNULL(SUM(ProductionQuantityMT), 0) FROM dbo.SaltProduction WHERE CAST(ProductionDate AS DATE) = @Today AND Status <> 'REJECTED') AS SaltTodayMT,
         (SELECT ISNULL(SUM(CollectedQuantityMT), 0) FROM dbo.GypsumEntries WHERE CAST(EntryDate AS DATE) = @Today AND Status <> 'REJECTED') AS GypsumTodayMT,
         (SELECT COUNT(*) FROM dbo.SalesInvoices WHERE CAST(InvoiceDate AS DATE) = @Today AND ISNULL(InvoiceStatus, '') <> 'CANCELLED') AS SalesInvoicesToday,
         (SELECT COUNT(*) FROM dbo.Approvals WHERE CurrentStatus IN ('SUBMITTED', 'UNDER_REVIEW', 'CORRECTION_REQUESTED')) AS PendingApprovals`,
      [{ name: 'Today', type: sql.Date, value: today }]
    );
    return res.json({ success: true, data: { role, date: today, summary: mdRes.recordset[0] || {}, saltDueToday, gypsumDueToday } });
  } catch (err) {
    next(err);
  }
}

async function getTomorrowWorkChecklist(req, res, next) {
  try {
    const todayParam = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.today || ''))
      ? String(req.query.today)
      : new Date().toISOString().slice(0, 10);
    const [ty, tm, td] = todayParam.split('-').map(Number);
    const tomDt = new Date(Date.UTC(ty, tm - 1, td + 1));
    const tomorrow = `${tomDt.getUTCFullYear()}-${String(tomDt.getUTCMonth() + 1).padStart(2, '0')}-${String(tomDt.getUTCDate()).padStart(2, '0')}`;

    const settingsRes = await executeQuery(`
      SELECT SettingKey, SettingValue FROM dbo.ReportSettings
      WHERE SettingKey IN ('SALT_HARVESTING_PERIOD_DAYS', 'GYPSUM_TAKEN_PERIOD_DAYS')
    `);
    const sMap = Object.fromEntries((settingsRes.recordset || []).map((r) => [r.SettingKey, parseInt(r.SettingValue, 10)]));
    const saltPeriodDays = Number.isFinite(sMap.SALT_HARVESTING_PERIOD_DAYS) && sMap.SALT_HARVESTING_PERIOD_DAYS > 0 ? sMap.SALT_HARVESTING_PERIOD_DAYS : 15;
    const gypsumPeriodDays = Number.isFinite(sMap.GYPSUM_TAKEN_PERIOD_DAYS) && sMap.GYPSUM_TAKEN_PERIOD_DAYS > 0 ? sMap.GYPSUM_TAKEN_PERIOD_DAYS : 700;

    const assignedIds = (req.user?.assignedSaltpanIds || []).map(Number).filter(Boolean);
    const scopeClause = req.user?.role === 'SUPERVISOR'
      ? (assignedIds.length > 0 ? `AND s.SaltpanId IN (${assignedIds.join(',')})` : 'AND 1 = 0')
      : '';

    const [saltPanRes, gypsumPanRes, weighmentRes] = await Promise.all([
      executeQuery(
        `SELECT s.SaltpanId, s.PanNumber, s.PanName, COALESCE(lp.LocationCode, s.Location) AS Location,
                s.PanCategory, lp.PlotName,
                s.WaterSuppliedDate,
                COALESCE(
                  CASE WHEN s.LastSaltHarvestDate IS NOT NULL THEN DATEADD(DAY, @SaltDays, s.LastSaltHarvestDate) END,
                  s.NextSaltHarvestDueDate,
                  s.ExpectedHarvestDate,
                  CASE WHEN s.WaterSuppliedDate IS NOT NULL THEN DATEADD(DAY, @SaltDays, s.WaterSuppliedDate) END,
                  CASE WHEN s.OpeningDate IS NOT NULL THEN DATEADD(DAY, @SaltDays, s.OpeningDate) END
                ) AS DueDate,
                'Harvesting Schedule' AS Source
         FROM dbo.Saltpans s
         INNER JOIN dbo.LocationPlots lp ON lp.PlotId = s.PlotId AND lp.IsActive = 1
         WHERE s.IsActive = 1 AND ISNULL(s.Status, 'ACTIVE') <> 'INACTIVE'
           AND s.PanCategory = 'PATTHY'
           AND COALESCE(
             CASE WHEN s.LastSaltHarvestDate IS NOT NULL THEN DATEADD(DAY, @SaltDays, s.LastSaltHarvestDate) END,
             s.NextSaltHarvestDueDate,
             s.ExpectedHarvestDate,
             CASE WHEN s.WaterSuppliedDate IS NOT NULL THEN DATEADD(DAY, @SaltDays, s.WaterSuppliedDate) END,
             CASE WHEN s.OpeningDate IS NOT NULL THEN DATEADD(DAY, @SaltDays, s.OpeningDate) END
           ) = @TomorrowDate ${scopeClause}
         ORDER BY COALESCE(lp.LocationCode, s.Location), lp.PlotName, s.PanNumber`,
        [
          { name: 'TomorrowDate', type: sql.Date, value: tomorrow },
          { name: 'SaltDays', type: sql.Int, value: saltPeriodDays },
        ]
      ),
      executeQuery(
        `SELECT s.SaltpanId, s.PanNumber, s.PanName, COALESCE(lp.LocationCode, s.Location) AS Location,
                s.PanCategory, lp.PlotName,
                s.WaterSuppliedDate,
                COALESCE(
                  CASE WHEN s.LastSaltHarvestDate IS NOT NULL THEN DATEADD(DAY, @GypsumDays, s.LastSaltHarvestDate) END,
                  s.NextSaltHarvestDueDate,
                  s.ExpectedHarvestDate,
                  CASE WHEN s.WaterSuppliedDate IS NOT NULL THEN DATEADD(DAY, @GypsumDays, s.WaterSuppliedDate) END,
                  CASE WHEN s.OpeningDate IS NOT NULL THEN DATEADD(DAY, @GypsumDays, s.OpeningDate) END
                ) AS DueDate,
                'Gypsum Schedule' AS Source
         FROM dbo.Saltpans s
         INNER JOIN dbo.LocationPlots lp ON lp.PlotId = s.PlotId AND lp.IsActive = 1
         WHERE s.IsActive = 1 AND ISNULL(s.Status, 'ACTIVE') <> 'INACTIVE'
           AND s.PanCategory = 'THEPPAM'
           AND COALESCE(
             CASE WHEN s.LastSaltHarvestDate IS NOT NULL THEN DATEADD(DAY, @GypsumDays, s.LastSaltHarvestDate) END,
             s.NextSaltHarvestDueDate,
             s.ExpectedHarvestDate,
             CASE WHEN s.WaterSuppliedDate IS NOT NULL THEN DATEADD(DAY, @GypsumDays, s.WaterSuppliedDate) END,
             CASE WHEN s.OpeningDate IS NOT NULL THEN DATEADD(DAY, @GypsumDays, s.OpeningDate) END
           ) = @TomorrowDate ${scopeClause}
         ORDER BY COALESCE(lp.LocationCode, s.Location), lp.PlotName, s.PanNumber`,
        [
          { name: 'TomorrowDate', type: sql.Date, value: tomorrow },
          { name: 'GypsumDays', type: sql.Int, value: gypsumPeriodDays },
        ]
      ),
      executeQuery(
        `IF OBJECT_ID('dbo.ProductWeighments', 'U') IS NOT NULL
            AND COL_LENGTH('dbo.ProductWeighments', 'NextHarvestDate') IS NOT NULL
         BEGIN
           SELECT w.WeighmentId, w.SaltpanId, w.ProductName, w.SiteName AS Location, w.PlotName,
                  w.PanNumber, w.NextHarvestDate AS DueDate, 'Weighment Schedule' AS Source
           FROM dbo.ProductWeighments w
           WHERE w.NextHarvestDate = @TomorrowDate
           ORDER BY w.NextHarvestDate ASC, w.WeighmentId DESC
         END
         ELSE SELECT TOP 0 CAST(NULL AS INT) AS WeighmentId`,
        [{ name: 'TomorrowDate', type: sql.Date, value: tomorrow }]
      ).catch(() => ({ recordset: [] })),
    ]);

    const saltDueTomorrow = [...(saltPanRes.recordset || [])];
    const gypsumDueTomorrow = [...(gypsumPanRes.recordset || [])];

    for (const w of weighmentRes.recordset || []) {
      const prodName = String(w.ProductName || '').toLowerCase();
      const item = {
        SaltpanId: w.SaltpanId,
        PanNumber: w.PanNumber || '-',
        PanName: w.ProductName || '-',
        Location: w.Location || '-',
        PlotName: w.PlotName || '-',
        DueDate: w.DueDate,
        Source: w.Source,
      };
      if (prodName.includes('gypsum')) {
        gypsumDueTomorrow.push(item);
      } else {
        saltDueTomorrow.push(item);
      }
    }

    res.json({
      success: true,
      data: {
        today: todayParam,
        tomorrow,
        saltPeriodDays,
        gypsumPeriodDays,
        saltDueTomorrow,
        gypsumDueTomorrow,
        totalDueTomorrow: saltDueTomorrow.length + gypsumDueTomorrow.length,
      },
    });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  getTodayWorkChecklist,
  getTomorrowWorkChecklist,
  getSupervisorDashboard,
  getManagerDashboard,
  getMdDashboard,
  updateMdCostConfig,
  addMdArea,
  addMdAcres,
};
