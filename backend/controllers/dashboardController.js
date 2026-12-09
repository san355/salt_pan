const { executeQuery, sql } = require('../config/db');
const { getSaltpanScopeFilter } = require('../middleware/rbac');
const { round, calculateTargetAchievement, calculateCostPerMT } = require('../utils/calculations');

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
    const today = new Date().toISOString().slice(0, 10);
    const scope = getSaltpanScopeFilter(req.user, 'SaltpanId');
    const panFilter = scope.clause;

    const assignedPansRes = await executeQuery(
      `SELECT s.*,
        (SELECT TOP 1 de.Status FROM dbo.DailyEntries de WHERE de.SaltpanId = s.SaltpanId AND de.EntryDate = @Today ORDER BY de.DailyEntryId DESC) AS TodayEntryStatus
       FROM dbo.Saltpans s
       WHERE s.IsActive = 1 AND ${panFilter.replace('SaltpanId', 's.SaltpanId')}
       ORDER BY s.PanNumber`,
      [{ name: 'Today', type: sql.Date, value: today }]
    );

    const kpiRes = await executeQuery(
      `SELECT
        (SELECT ISNULL(SUM(ProductionQuantityMT), 0) FROM dbo.SaltProduction WHERE ProductionDate = @Today AND Status <> 'REJECTED' AND ${panFilter}) AS TodaySaltMT,
        (SELECT ISNULL(SUM(CollectedQuantityMT), 0) FROM dbo.GypsumEntries WHERE EntryDate = @Today AND Status <> 'REJECTED' AND ${panFilter}) AS TodayGypsumMT,
        (SELECT ISNULL(AVG(DensityBe), 0) FROM dbo.PanReadings WHERE ReadingDate = @Today AND ${panFilter}) AS AvgDensityToday,
        (SELECT COUNT(*) FROM dbo.LabourAttendance WHERE AttendanceDate = @Today AND AttendanceStatus IN ('PRESENT','HALF_DAY') AND ${panFilter}) AS WorkersPresentToday,
        (SELECT COUNT(*) FROM dbo.DailyEntries WHERE SupervisorId = @UserId AND Status IN ('DRAFT','SUBMITTED','UNDER_REVIEW')) AS PendingSubmissions,
        (SELECT COUNT(*) FROM dbo.DailyEntries WHERE SupervisorId = @UserId AND Status = 'REJECTED') AS RejectedEntries`,
      [
        { name: 'Today', type: sql.Date, value: today },
        { name: 'UserId', type: sql.Int, value: req.user.userId },
      ]
    );

    const waterReadings = await executeQuery(
      `SELECT TOP 8 we.*, s.PanNumber, s.PanName
       FROM dbo.DailyWaterEntries we
       LEFT JOIN dbo.Saltpans s ON s.SaltpanId = we.SaltpanId
       WHERE we.SaltpanId IS NULL OR ${panFilter.replace('SaltpanId', 'we.SaltpanId')}
       ORDER BY we.EntryDate DESC, we.WaterEntryId DESC`
    );

    const densityReadings = await executeQuery(
      `SELECT TOP 8 pr.*, s.PanNumber, s.PanName
       FROM dbo.PanReadings pr
       INNER JOIN dbo.Saltpans s ON s.SaltpanId = pr.SaltpanId
       WHERE ${panFilter.replace('SaltpanId', 'pr.SaltpanId')}
       ORDER BY pr.ReadingDate DESC, pr.ReadingTime DESC`
    );

    const maintAlerts = await executeQuery(
      `SELECT TOP 8 br.BreakdownId, eq.EquipmentCode, eq.EquipmentName, br.ProblemDescription, br.Severity, br.Status, br.BreakdownDate
       FROM dbo.BreakdownRecords br
       INNER JOIN dbo.Equipment eq ON eq.EquipmentId = br.EquipmentId
       WHERE br.Status <> 'RESOLVED'
       ORDER BY br.BreakdownDate DESC`
    );

    const recentActivity = await executeQuery(
      `SELECT TOP 10 de.DailyEntryId, de.EntryDate, de.Shift, s.PanNumber, s.PanName, de.SaltProductionMT, de.GypsumCollectedMT, de.Status, de.RejectionReason
       FROM dbo.DailyEntries de
       INNER JOIN dbo.Saltpans s ON s.SaltpanId = de.SaltpanId
       WHERE ${panFilter.replace('SaltpanId', 'de.SaltpanId')}
       ORDER BY de.EntryDate DESC, de.DailyEntryId DESC`
    );

    res.json({
      success: true,
      data: {
        today,
        kpis: kpiRes.recordset[0],
        assignedSaltpans: assignedPansRes.recordset,
        recentWaterReadings: waterReadings.recordset,
        recentDensityReadings: densityReadings.recordset,
        maintenanceAlerts: maintAlerts.recordset,
        recentActivity: recentActivity.recordset,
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
    const scope = getSaltpanScopeFilter(req.user, 'SaltpanId');
    const panFilter = scope.clause;

    const kpiRes = await executeQuery(
      `SELECT
        (SELECT COUNT(*) FROM dbo.Saltpans WHERE IsActive = 1 AND ${panFilter}) AS AssignedSaltpans,
        (SELECT COUNT(*) FROM dbo.Approvals WHERE CurrentStatus IN ('SUBMITTED','UNDER_REVIEW','CORRECTION_REQUESTED')) AS PendingVerifications,
        (SELECT COUNT(*) FROM dbo.DailyEntries WHERE Status = 'APPROVED' AND EntryDate BETWEEN @StartDate AND @EndDate AND ${panFilter}) AS ApprovedReports,
        (SELECT COUNT(*) FROM dbo.DailyEntries WHERE Status = 'REJECTED' AND EntryDate BETWEEN @StartDate AND @EndDate AND ${panFilter}) AS RejectedReports,
        (SELECT ISNULL(SUM(ProductionQuantityMT), 0) FROM dbo.SaltProduction WHERE ProductionDate = @Today AND Status <> 'REJECTED' AND ${panFilter}) AS TodaySaltMT,
        (SELECT ISNULL(SUM(ProductionQuantityMT), 0) FROM dbo.SaltProduction WHERE ProductionDate BETWEEN @StartDate AND @EndDate AND Status <> 'REJECTED' AND ${panFilter}) AS MonthlySaltMT,
        (SELECT ISNULL(SUM(CollectedQuantityMT), 0) FROM dbo.GypsumEntries WHERE EntryDate BETWEEN @StartDate AND @EndDate AND Status <> 'REJECTED' AND ${panFilter}) AS MonthlyGypsumMT,
        (SELECT COUNT(*) FROM dbo.LabourAttendance WHERE AttendanceDate = @Today AND AttendanceStatus IN ('PRESENT','HALF_DAY') AND ${panFilter}) AS WorkersPresentToday,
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

    const breakdowns = await executeQuery(
      `SELECT TOP 10 br.*, eq.EquipmentCode, eq.EquipmentName, s.PanNumber
       FROM dbo.BreakdownRecords br
       INNER JOIN dbo.Equipment eq ON eq.EquipmentId = br.EquipmentId
       LEFT JOIN dbo.Saltpans s ON s.SaltpanId = br.SaltpanId
       WHERE br.Status <> 'RESOLVED'
       ORDER BY br.BreakdownDate DESC`
    );

    const abnormalDensity = await executeQuery(
      `SELECT TOP 10 pr.ReadingId, pr.ReadingDate, pr.DensityBe, pr.WaterLevelCm, s.PanNumber, s.PanName
       FROM dbo.PanReadings pr
       INNER JOIN dbo.Saltpans s ON s.SaltpanId = pr.SaltpanId
       WHERE pr.IsAbnormal = 1 AND pr.ReadingDate BETWEEN @StartDate AND @EndDate
       ORDER BY pr.ReadingDate DESC`,
      [
        { name: 'StartDate', type: sql.Date, value: startDate },
        { name: 'EndDate', type: sql.Date, value: endDate },
      ]
    );

    const panPerformance = await executeQuery(
      `EXEC dbo.sp_GetProductionSummary @StartDate = @StartDate, @EndDate = @EndDate, @SaltpanId = NULL`,
      [
        { name: 'StartDate', type: sql.Date, value: startDate },
        { name: 'EndDate', type: sql.Date, value: endDate },
      ]
    );

    res.json({
      success: true,
      data: {
        startDate,
        endDate,
        kpis: {
          ...kpiRes.recordset[0],
          MonthlyTargetMT: monthlyTargetMT,
          TargetAchievementPct: calculateTargetAchievement(monthlySaltMT, monthlyTargetMT),
        },
        pendingQueue: pendingQueue.recordset,
        breakdowns: breakdowns.recordset,
        abnormalDensityExceptions: abnormalDensity.recordset,
        panPerformance: panPerformance.recordset,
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

    const params = [
      { name: 'Today', type: sql.Date, value: today },
      { name: 'StartDate', type: sql.Date, value: startDate },
      { name: 'EndDate', type: sql.Date, value: endDate },
      { name: 'SaltpanId', type: sql.Int, value: saltpanId },
      { name: 'ProductId', type: sql.Int, value: productId },
      { name: 'SupervisorId', type: sql.Int, value: supervisorId },
      { name: 'Status', type: sql.NVarChar(30), value: status },
    ];

    const kpiRes = await executeQuery(
      `SELECT
        (SELECT COUNT(*) FROM dbo.Saltpans WHERE IsActive = 1) AS TotalSaltpans,
        (SELECT COUNT(*) FROM dbo.Saltpans WHERE IsActive = 1 AND Status = 'ACTIVE') AS ActiveSaltpans,
        (SELECT ISNULL(SUM(ProductionQuantityMT),0) FROM dbo.SaltProduction WHERE ProductionDate = @Today AND Status <> 'REJECTED' AND (@SaltpanId IS NULL OR SaltpanId = @SaltpanId) AND (@ProductId IS NULL OR ProductId = @ProductId)) AS TodaySaltProductionMT,
        (SELECT ISNULL(SUM(ProductionQuantityMT),0) FROM dbo.SaltProduction WHERE ProductionDate BETWEEN @StartDate AND @EndDate AND Status <> 'REJECTED' AND (@SaltpanId IS NULL OR SaltpanId = @SaltpanId) AND (@ProductId IS NULL OR ProductId = @ProductId)) AS MonthlySaltProductionMT,
        (SELECT ISNULL(SUM(CollectedQuantityMT),0) FROM dbo.GypsumEntries WHERE EntryDate = @Today AND Status <> 'REJECTED' AND (@SaltpanId IS NULL OR SaltpanId = @SaltpanId)) AS TodayGypsumMT,
        (SELECT ISNULL(SUM(CollectedQuantityMT),0) FROM dbo.GypsumEntries WHERE EntryDate BETWEEN @StartDate AND @EndDate AND Status <> 'REJECTED' AND (@SaltpanId IS NULL OR SaltpanId = @SaltpanId)) AS MonthlyGypsumMT,
        (SELECT ISNULL(SUM(Amount),0) FROM dbo.ExpenseRegister WHERE ExpenseDate BETWEEN @StartDate AND @EndDate AND Status <> 'REJECTED' AND (@SaltpanId IS NULL OR SaltpanId = @SaltpanId)) AS OperatingExpenses,
        (SELECT COUNT(*) FROM dbo.LabourAttendance WHERE AttendanceDate = @Today AND AttendanceStatus IN ('PRESENT','HALF_DAY') AND (@SaltpanId IS NULL OR SaltpanId = @SaltpanId)) AS WorkersPresentToday,
        (SELECT COUNT(*) FROM dbo.Approvals WHERE CurrentStatus IN ('SUBMITTED','UNDER_REVIEW','CORRECTION_REQUESTED')) AS PendingApprovals`,
      params
    );

    const k = kpiRes.recordset[0];
    const productionCostPerMT = calculateCostPerMT(k.OperatingExpenses, k.MonthlySaltProductionMT);

    // Charts
    const dailySaltTrend = await executeQuery(
      `SELECT CONVERT(VARCHAR(10), ProductionDate, 120) AS Date, SUM(ProductionQuantityMT) AS SaltMT, SUM(HarvestedQuantityMT) AS HarvestedMT
       FROM dbo.SaltProduction
       WHERE ProductionDate BETWEEN @StartDate AND @EndDate AND Status <> 'REJECTED'
         AND (@SaltpanId IS NULL OR SaltpanId = @SaltpanId)
       GROUP BY ProductionDate
       ORDER BY ProductionDate`,
      params
    );

    const gypsumTrend = await executeQuery(
      `SELECT CONVERT(VARCHAR(10), EntryDate, 120) AS Date, SUM(FormationQuantityMT) AS FormationMT, SUM(CollectedQuantityMT) AS CollectedMT
       FROM dbo.GypsumEntries
       WHERE EntryDate BETWEEN @StartDate AND @EndDate AND Status <> 'REJECTED'
         AND (@SaltpanId IS NULL OR SaltpanId = @SaltpanId)
       GROUP BY EntryDate
       ORDER BY EntryDate`,
      params
    );

    const monthlyComparison = await executeQuery(
      `SELECT TOP 6
          FORMAT(ProductionDate, 'yyyy-MM') AS MonthKey,
          SUM(ProductionQuantityMT) AS SaltMT
       FROM dbo.SaltProduction
       WHERE Status <> 'REJECTED'
       GROUP BY FORMAT(ProductionDate, 'yyyy-MM')
       ORDER BY MonthKey`
    );

    const panComparisonRes = await executeQuery(
      `EXEC dbo.sp_GetProductionSummary @StartDate = @StartDate, @EndDate = @EndDate, @SaltpanId = @SaltpanId`,
      params
    );

    const waterUtilRes = await executeQuery(
      `EXEC dbo.sp_GetWaterBalanceSummary @StartDate = @StartDate, @EndDate = @EndDate, @SaltpanId = @SaltpanId`,
      params
    );

    const densityTrend = await executeQuery(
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
    );

    const labourExpenses = await executeQuery(
      `SELECT CONVERT(VARCHAR(10), AttendanceDate, 120) AS Date,
              SUM(CalculatedWage) AS WageAmount,
              COUNT(*) AS WorkerCount
       FROM dbo.LabourAttendance
       WHERE AttendanceDate BETWEEN @StartDate AND @EndDate AND Status <> 'REJECTED'
         AND (@SaltpanId IS NULL OR SaltpanId = @SaltpanId)
       GROUP BY AttendanceDate
       ORDER BY AttendanceDate`,
      params
    );

    const expensesByCategory = await executeQuery(
      `SELECT ec.CategoryName, ISNULL(SUM(er.Amount), 0) AS Amount
       FROM dbo.ExpenseCategories ec
       LEFT JOIN dbo.ExpenseRegister er
         ON er.CategoryId = ec.CategoryId
         AND er.ExpenseDate BETWEEN @StartDate AND @EndDate
         AND er.Status <> 'REJECTED'
         AND (@SaltpanId IS NULL OR er.SaltpanId = @SaltpanId)
       WHERE ec.IsActive = 1
       GROUP BY ec.CategoryName
       ORDER BY Amount DESC`,
      params
    );

    const stockVsDispatch = await executeQuery(
      `SELECT p.ProductName,
              ISNULL(sr.ClosingStockMT, 0) AS ClosingStockMT,
              ISNULL((SELECT SUM(d.QuantityMT) FROM dbo.DispatchRegister d WHERE d.ProductId = p.ProductId AND d.DispatchDate BETWEEN @StartDate AND @EndDate AND d.DeliveryStatus <> 'CANCELLED'), 0) AS DispatchedMT
       FROM dbo.Products p
       LEFT JOIN dbo.StockRegister sr ON sr.ProductId = p.ProductId AND sr.SaltpanId IS NULL
       WHERE p.IsActive = 1
       ORDER BY p.ProductId`,
      params
    );

    // Tables
    const recentDailyReports = await executeQuery(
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
    );

    const pendingApprovalsList = await executeQuery(
      `SELECT TOP 15 a.ApprovalId, a.ModuleName, a.RecordId, a.CurrentStatus, a.SubmittedAt,
              s.PanNumber, s.PanName, u.FullName AS SubmittedByName
       FROM dbo.Approvals a
       LEFT JOIN dbo.Saltpans s ON s.SaltpanId = a.SaltpanId
       INNER JOIN dbo.Users u ON u.UserId = a.SubmittedBy
       WHERE a.CurrentStatus IN ('SUBMITTED','UNDER_REVIEW','CORRECTION_REQUESTED')
       ORDER BY a.SubmittedAt DESC`
    );

    const breakdownsList = await executeQuery(
      `SELECT TOP 10 br.BreakdownId, eq.EquipmentCode, eq.EquipmentName, br.Severity, br.Status, br.BreakdownDate, br.ProblemDescription, s.PanNumber
       FROM dbo.BreakdownRecords br
       INNER JOIN dbo.Equipment eq ON eq.EquipmentId = br.EquipmentId
       LEFT JOIN dbo.Saltpans s ON s.SaltpanId = br.SaltpanId
       WHERE br.Status <> 'RESOLVED'
       ORDER BY br.BreakdownDate DESC`
    );

    const lowStockAlerts = await executeQuery(
      `SELECT sr.ProductId, p.ProductCode, p.ProductName, p.Unit, sr.ClosingStockMT, p.ReorderLevelMT
       FROM dbo.StockRegister sr
       INNER JOIN dbo.Products p ON p.ProductId = sr.ProductId
       WHERE sr.SaltpanId IS NULL AND p.IsActive = 1 AND sr.ClosingStockMT <= p.ReorderLevelMT`
    );

    const operationalExceptions = await executeQuery(
      `SELECT TOP 10 'ABNORMAL_DENSITY' AS ExceptionType, pr.ReadingDate AS EventDate,
              CONCAT(s.PanNumber, ': ', pr.DensityBe, ' Be (Level ', pr.WaterLevelCm, ' cm)') AS Details
       FROM dbo.PanReadings pr
       INNER JOIN dbo.Saltpans s ON s.SaltpanId = pr.SaltpanId
       WHERE pr.IsAbnormal = 1 AND pr.ReadingDate BETWEEN @StartDate AND @EndDate
       ORDER BY pr.ReadingDate DESC`,
      params
    );

    res.json({
      success: true,
      data: {
        filters: { startDate, endDate, saltpanId, productId, supervisorId, status },
        kpis: {
          ...k,
          ProductionCostPerMT: productionCostPerMT,
        },
        charts: {
          dailySaltTrend: dailySaltTrend.recordset,
          monthlyComparison: monthlyComparison.recordset,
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
          recentDailyReports: recentDailyReports.recordset,
          pendingApprovals: pendingApprovalsList.recordset,
          machineryBreakdowns: breakdownsList.recordset,
          lowStockAlerts: lowStockAlerts.recordset,
          operationalExceptions: operationalExceptions.recordset,
        },
      },
    });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  getSupervisorDashboard,
  getManagerDashboard,
  getMdDashboard,
};
