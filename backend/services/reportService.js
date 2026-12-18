const { executeQuery, sql } = require('../config/db');
const ApiError = require('../utils/apiError');
const { round, calculateTargetAchievement, calculateCostPerMT } = require('../utils/calculations');

function fmtDate(d) {
  if (!d) return '-';
  if (d instanceof Date) return d.toISOString().slice(0, 10);
  return String(d).slice(0, 10);
}

async function getOrgName() {
  const r = await executeQuery(`SELECT SettingValue FROM dbo.ReportSettings WHERE SettingKey = 'ORG_NAME'`);
  return r.recordset[0]?.SettingValue || 'SBM Group';
}

async function getSaltpanScopeLabel(saltpanId) {
  if (!saltpanId) return 'All Active Saltpans';
  const r = await executeQuery(`SELECT PanNumber, PanName FROM dbo.Saltpans WHERE SaltpanId = @Id`, [
    { name: 'Id', type: sql.Int, value: saltpanId },
  ]);
  return r.recordset[0] ? `${r.recordset[0].PanNumber} — ${r.recordset[0].PanName}` : `Saltpan #${saltpanId}`;
}

/**
 * Build structured report data (columns, rows, totals, metadata) for all 13 ERP reports.
 */
async function buildReportData(reportType, filters, user) {
  const today = new Date().toISOString().slice(0, 10);
  const monthStart = `${today.slice(0, 8)}01`;
  const startDate = filters.startDate || monthStart;
  const endDate = filters.endDate || today;
  const saltpanId = filters.saltpanId ? parseInt(filters.saltpanId, 10) : null;
  const productId = filters.productId ? parseInt(filters.productId, 10) : null;
  const status = filters.status || null;

  // Enforce supervisor scope
  let supervisorPanClause = '1=1';
  if (user.role === 'SUPERVISOR') {
    const ids = user.assignedSaltpanIds.join(',') || '0';
    supervisorPanClause = `SaltpanId IN (${ids})`;
  }

  const orgName = await getOrgName();
  const saltpanScopeText = await getSaltpanScopeLabel(saltpanId);
  const baseParams = [
    { name: 'StartDate', type: sql.Date, value: startDate },
    { name: 'EndDate', type: sql.Date, value: endDate },
    { name: 'SaltpanId', type: sql.Int, value: saltpanId },
    { name: 'ProductId', type: sql.Int, value: productId },
    { name: 'Status', type: sql.NVarChar(30), value: status },
  ];

  let reportTitle = '';
  let columns = [];
  let rows = [];
  let totals = {};

  switch (reportType) {
    case 'daily-saltpan':
    case 'daily': {
      reportTitle = 'Daily Saltpan Production & Operations Report';
      columns = [
        { key: 'EntryDate', label: 'Date', width: 12 },
        { key: 'PanNumber', label: 'Pan Code', width: 11 },
        { key: 'PanName', label: 'Saltpan Name', width: 24 },
        { key: 'Shift', label: 'Shift', width: 10 },
        { key: 'RawSeawaterReceivedKL', label: 'Seawater (KL)', width: 14, align: 'right' },
        { key: 'WaterLevelCm', label: 'Level (cm)', width: 11, align: 'right' },
        { key: 'BrineDensityBe', label: 'Density (Be)', width: 12, align: 'right' },
        { key: 'SaltProductionMT', label: 'Salt (MT)', width: 12, align: 'right' },
        { key: 'GypsumCollectedMT', label: 'Gypsum (MT)', width: 13, align: 'right' },
        { key: 'RainfallMm', label: 'Rain (mm)', width: 11, align: 'right' },
        { key: 'Status', label: 'Status', width: 14 },
      ];
      const res = await executeQuery(
        `SELECT de.*, s.PanNumber, s.PanName
         FROM dbo.DailyEntries de
         INNER JOIN dbo.Saltpans s ON s.SaltpanId = de.SaltpanId
         WHERE de.EntryDate BETWEEN @StartDate AND @EndDate
           AND (@SaltpanId IS NULL OR de.SaltpanId = @SaltpanId)
           AND (@Status IS NULL OR de.Status = @Status)
           AND ${supervisorPanClause.replace('SaltpanId', 'de.SaltpanId')}
         ORDER BY de.EntryDate DESC, s.PanNumber`,
        baseParams
      );
      rows = res.recordset.map((r) => ({
        ...r,
        EntryDate: fmtDate(r.EntryDate),
        RawSeawaterReceivedKL: round(r.RawSeawaterReceivedKL, 2),
        WaterLevelCm: round(r.WaterLevelCm, 2),
        BrineDensityBe: round(r.BrineDensityBe, 2),
        SaltProductionMT: round(r.SaltProductionMT, 3),
        GypsumCollectedMT: round(r.GypsumCollectedMT, 3),
        RainfallMm: round(r.RainfallMm, 2),
      }));
      totals = {
        RawSeawaterReceivedKL: round(rows.reduce((s, r) => s + r.RawSeawaterReceivedKL, 0), 2),
        SaltProductionMT: round(rows.reduce((s, r) => s + r.SaltProductionMT, 0), 3),
        GypsumCollectedMT: round(rows.reduce((s, r) => s + r.GypsumCollectedMT, 0), 3),
      };
      break;
    }

    case 'pan-water': {
      reportTitle = 'Pan-wise Water Balance Report';
      columns = [
        { key: 'PanNumber', label: 'Pan Code', width: 12 },
        { key: 'PanName', label: 'Saltpan Name', width: 26 },
        { key: 'CapacityKL', label: 'Capacity (KL)', width: 14, align: 'right' },
        { key: 'CurrentWaterLevelCm', label: 'Curr Level (cm)', width: 14, align: 'right' },
        { key: 'OpeningBalanceKL', label: 'Opening (KL)', width: 14, align: 'right' },
        { key: 'TotalReceivedKL', label: 'Received (KL)', width: 14, align: 'right' },
        { key: 'TotalTransferredOutKL', label: 'Outflow (KL)', width: 14, align: 'right' },
        { key: 'TotalLossKL', label: 'Losses (KL)', width: 12, align: 'right' },
        { key: 'CalculatedClosingBalanceKL', label: 'Closing (KL)', width: 14, align: 'right' },
      ];
      const res = await executeQuery(
        `EXEC dbo.sp_GetWaterBalanceSummary @StartDate = @StartDate, @EndDate = @EndDate, @SaltpanId = @SaltpanId`,
        baseParams
      );
      rows = res.recordset
        .filter((r) => user.role !== 'SUPERVISOR' || user.assignedSaltpanIds.includes(r.SaltpanId))
        .map((r) => ({
          ...r,
          CapacityKL: round(r.CapacityKL, 2),
          CurrentWaterLevelCm: round(r.CurrentWaterLevelCm, 2),
          OpeningBalanceKL: round(r.OpeningBalanceKL, 2),
          TotalReceivedKL: round(r.TotalReceivedKL, 2),
          TotalTransferredOutKL: round(r.TotalTransferredOutKL, 2),
          TotalLossKL: round(r.TotalLossKL, 2),
          CalculatedClosingBalanceKL: round(r.CalculatedClosingBalanceKL, 2),
        }));
      totals = {
        TotalReceivedKL: round(rows.reduce((s, r) => s + r.TotalReceivedKL, 0), 2),
        TotalTransferredOutKL: round(rows.reduce((s, r) => s + r.TotalTransferredOutKL, 0), 2),
        TotalLossKL: round(rows.reduce((s, r) => s + r.TotalLossKL, 0), 2),
      };
      break;
    }

    case 'brine-density': {
      reportTitle = 'Brine Density Monitoring Report';
      columns = [
        { key: 'ReadingDate', label: 'Date', width: 12 },
        { key: 'PanNumber', label: 'Pan Code', width: 11 },
        { key: 'PanName', label: 'Saltpan Name', width: 22 },
        { key: 'SessionType', label: 'Session', width: 11 },
        { key: 'DensityBe', label: 'Density (Be)', width: 13, align: 'right' },
        { key: 'WaterLevelCm', label: 'Level (cm)', width: 12, align: 'right' },
        { key: 'TemperatureC', label: 'Temp (C)', width: 11, align: 'right' },
        { key: 'WeatherCondition', label: 'Weather', width: 15 },
        { key: 'AbnormalFlag', label: 'Alert', width: 10 },
      ];
      const res = await executeQuery(
        `SELECT pr.*, s.PanNumber, s.PanName
         FROM dbo.PanReadings pr
         INNER JOIN dbo.Saltpans s ON s.SaltpanId = pr.SaltpanId
         WHERE pr.ReadingDate BETWEEN @StartDate AND @EndDate
           AND (@SaltpanId IS NULL OR pr.SaltpanId = @SaltpanId)
           AND ${supervisorPanClause.replace('SaltpanId', 'pr.SaltpanId')}
         ORDER BY pr.ReadingDate DESC, s.PanNumber`,
        baseParams
      );
      rows = res.recordset.map((r) => ({
        ...r,
        ReadingDate: fmtDate(r.ReadingDate),
        DensityBe: round(r.DensityBe, 2),
        WaterLevelCm: round(r.WaterLevelCm, 2),
        TemperatureC: r.TemperatureC !== null ? round(r.TemperatureC, 1) : '-',
        AbnormalFlag: r.IsAbnormal ? 'ABNORMAL' : 'Normal',
      }));
      break;
    }

    case 'gypsum-production': {
      reportTitle = 'Gypsum Formation & Collection Report';
      columns = [
        { key: 'EntryDate', label: 'Date', width: 12 },
        { key: 'PanNumber', label: 'Pan Code', width: 12 },
        { key: 'CollectionArea', label: 'Collection Area', width: 22 },
        { key: 'FormationQuantityMT', label: 'Formation (MT)', width: 15, align: 'right' },
        { key: 'CollectedQuantityMT', label: 'Collected (MT)', width: 15, align: 'right' },
        { key: 'QualityGrade', label: 'Grade', width: 16 },
        { key: 'Status', label: 'Status', width: 14 },
      ];
      const res = await executeQuery(
        `SELECT g.*, ISNULL(s.PanNumber, 'COMMON') AS PanNumber
         FROM dbo.GypsumEntries g
         LEFT JOIN dbo.Saltpans s ON s.SaltpanId = g.SaltpanId
         WHERE g.EntryDate BETWEEN @StartDate AND @EndDate
           AND (@SaltpanId IS NULL OR g.SaltpanId = @SaltpanId)
           AND (@Status IS NULL OR g.Status = @Status)
         ORDER BY g.EntryDate DESC`,
        baseParams
      );
      rows = res.recordset.map((r) => ({
        ...r,
        EntryDate: fmtDate(r.EntryDate),
        CollectionArea: r.CollectionArea || r.PanNumber,
        FormationQuantityMT: round(r.FormationQuantityMT, 3),
        CollectedQuantityMT: round(r.CollectedQuantityMT, 3),
      }));
      totals = {
        FormationQuantityMT: round(rows.reduce((s, r) => s + r.FormationQuantityMT, 0), 3),
        CollectedQuantityMT: round(rows.reduce((s, r) => s + r.CollectedQuantityMT, 0), 3),
      };
      break;
    }

    case 'salt-production':
    case 'production': {
      reportTitle = 'Salt Production & Harvesting Report';
      columns = [
        { key: 'ProductionDate', label: 'Date', width: 12 },
        { key: 'PanNumber', label: 'Pan Code', width: 11 },
        { key: 'PanName', label: 'Saltpan Name', width: 22 },
        { key: 'ProductName', label: 'Product', width: 16 },
        { key: 'ProductionQuantityMT', label: 'Produced (MT)', width: 15, align: 'right' },
        { key: 'HarvestedQuantityMT', label: 'Harvested (MT)', width: 15, align: 'right' },
        { key: 'QualityGrade', label: 'Grade', width: 16 },
        { key: 'Status', label: 'Status', width: 14 },
      ];
      const res = await executeQuery(
        `SELECT sp.*, s.PanNumber, s.PanName, p.ProductName
         FROM dbo.SaltProduction sp
         INNER JOIN dbo.Saltpans s ON s.SaltpanId = sp.SaltpanId
         INNER JOIN dbo.Products p ON p.ProductId = sp.ProductId
         WHERE sp.ProductionDate BETWEEN @StartDate AND @EndDate
           AND (@SaltpanId IS NULL OR sp.SaltpanId = @SaltpanId)
           AND (@ProductId IS NULL OR sp.ProductId = @ProductId)
           AND (@Status IS NULL OR sp.Status = @Status)
           AND ${supervisorPanClause.replace('SaltpanId', 'sp.SaltpanId')}
         ORDER BY sp.ProductionDate DESC, s.PanNumber`,
        baseParams
      );
      rows = res.recordset.map((r) => ({
        ...r,
        ProductionDate: fmtDate(r.ProductionDate),
        ProductionQuantityMT: round(r.ProductionQuantityMT, 3),
        HarvestedQuantityMT: round(r.HarvestedQuantityMT, 3),
      }));
      totals = {
        ProductionQuantityMT: round(rows.reduce((s, r) => s + r.ProductionQuantityMT, 0), 3),
        HarvestedQuantityMT: round(rows.reduce((s, r) => s + r.HarvestedQuantityMT, 0), 3),
      };
      break;
    }

    case 'labour-attendance': {
      reportTitle = 'Labour Attendance & Wage Expense Report';
      columns = [
        { key: 'AttendanceDate', label: 'Date', width: 12 },
        { key: 'EmployeeCode', label: 'Emp Code', width: 12 },
        { key: 'EmployeeName', label: 'Employee Name', width: 22 },
        { key: 'EmploymentType', label: 'Type', width: 13 },
        { key: 'PanNumber', label: 'Saltpan', width: 11 },
        { key: 'AttendanceStatus', label: 'Status', width: 12 },
        { key: 'DailyWageRate', label: 'Wage Rate', width: 12, align: 'right' },
        { key: 'CalculatedWage', label: 'Wage (INR)', width: 13, align: 'right' },
      ];
      const res = await executeQuery(
        `SELECT la.*, e.EmployeeCode, e.Name AS EmployeeName, e.EmploymentType, s.PanNumber
         FROM dbo.LabourAttendance la
         INNER JOIN dbo.Employees e ON e.EmployeeId = la.EmployeeId
         INNER JOIN dbo.Saltpans s ON s.SaltpanId = la.SaltpanId
         WHERE la.AttendanceDate BETWEEN @StartDate AND @EndDate
           AND (@SaltpanId IS NULL OR la.SaltpanId = @SaltpanId)
           AND ${supervisorPanClause.replace('SaltpanId', 'la.SaltpanId')}
         ORDER BY la.AttendanceDate DESC, e.EmployeeCode`,
        baseParams
      );
      rows = res.recordset.map((r) => ({
        ...r,
        AttendanceDate: fmtDate(r.AttendanceDate),
        DailyWageRate: round(r.DailyWageRate, 2),
        CalculatedWage: round(r.CalculatedWage, 2),
      }));
      totals = {
        CalculatedWage: round(rows.reduce((s, r) => s + r.CalculatedWage, 0), 2),
      };
      break;
    }

    case 'machinery-maintenance': {
      reportTitle = 'Machinery Maintenance & Breakdown Report';
      columns = [
        { key: 'RequestDate', label: 'Date', width: 12 },
        { key: 'EquipmentCode', label: 'Eq Code', width: 12 },
        { key: 'EquipmentName', label: 'Equipment', width: 26 },
        { key: 'EquipmentType', label: 'Type', width: 12 },
        { key: 'MaintenanceType', label: 'Category', width: 14 },
        { key: 'AssignedTechnician', label: 'Technician', width: 18 },
        { key: 'DowntimeHours', label: 'Downtime (h)', width: 13, align: 'right' },
        { key: 'RepairCost', label: 'Repair Cost', width: 13, align: 'right' },
        { key: 'Status', label: 'Status', width: 14 },
      ];
      const res = await executeQuery(
        `SELECT m.*, eq.EquipmentCode, eq.EquipmentName, eq.EquipmentType
         FROM dbo.MaintenanceLogs m
         INNER JOIN dbo.Equipment eq ON eq.EquipmentId = m.EquipmentId
         WHERE m.RequestDate BETWEEN @StartDate AND @EndDate
           AND (@SaltpanId IS NULL OR m.SaltpanId = @SaltpanId)
         ORDER BY m.RequestDate DESC`,
        baseParams
      );
      rows = res.recordset.map((r) => ({
        ...r,
        RequestDate: fmtDate(r.RequestDate),
        DowntimeHours: round(r.DowntimeHours, 2),
        RepairCost: round(r.RepairCost, 2),
      }));
      totals = {
        DowntimeHours: round(rows.reduce((s, r) => s + r.DowntimeHours, 0), 2),
        RepairCost: round(rows.reduce((s, r) => s + r.RepairCost, 0), 2),
      };
      break;
    }

    case 'stock': {
      reportTitle = 'Inventory Stock Ledger Report';
      columns = [
        { key: 'ProductCode', label: 'Code', width: 12 },
        { key: 'ProductName', label: 'Product', width: 20 },
        { key: 'Unit', label: 'Unit', width: 8 },
        { key: 'OpeningStockMT', label: 'Opening', width: 13, align: 'right' },
        { key: 'ProductionReceiptsMT', label: 'Production', width: 13, align: 'right' },
        { key: 'PurchaseReceiptsMT', label: 'Receipts', width: 13, align: 'right' },
        { key: 'DispatchOutMT', label: 'Dispatch', width: 13, align: 'right' },
        { key: 'ApprovedAdjustmentsMT', label: 'Adj', width: 11, align: 'right' },
        { key: 'ClosingStockMT', label: 'Closing Stock', width: 15, align: 'right' },
      ];
      const res = await executeQuery(
        `SELECT sr.*, p.ProductCode, p.ProductName, p.Unit
         FROM dbo.StockRegister sr
         INNER JOIN dbo.Products p ON p.ProductId = sr.ProductId
         WHERE sr.SaltpanId IS NULL AND (@ProductId IS NULL OR sr.ProductId = @ProductId)
         ORDER BY p.ProductId`,
        baseParams
      );
      rows = res.recordset.map((r) => ({
        ...r,
        OpeningStockMT: round(r.OpeningStockMT, 3),
        ProductionReceiptsMT: round(r.ProductionReceiptsMT, 3),
        PurchaseReceiptsMT: round(r.PurchaseReceiptsMT, 3),
        DispatchOutMT: round(r.DispatchOutMT, 3),
        ApprovedAdjustmentsMT: round(r.ApprovedAdjustmentsMT, 3),
        ClosingStockMT: round(r.ClosingStockMT, 3),
      }));
      totals = {
        ClosingStockMT: round(rows.reduce((s, r) => s + r.ClosingStockMT, 0), 3),
      };
      break;
    }

    case 'dispatch': {
      reportTitle = 'Customer & Vehicle Dispatch Report';
      columns = [
        { key: 'DispatchNumber', label: 'Dispatch #', width: 15 },
        { key: 'DispatchDate', label: 'Date', width: 12 },
        { key: 'ProductName', label: 'Product', width: 16 },
        { key: 'CustomerName', label: 'Customer', width: 24 },
        { key: 'VehicleNumber', label: 'Vehicle #', width: 15 },
        { key: 'QuantityMT', label: 'Qty (MT)', width: 12, align: 'right' },
        { key: 'RatePerMT', label: 'Rate', width: 11, align: 'right' },
        { key: 'TotalAmount', label: 'Amount (INR)', width: 14, align: 'right' },
        { key: 'DeliveryStatus', label: 'Status', width: 13 },
      ];
      const res = await executeQuery(
        `SELECT d.*, p.ProductName, c.CustomerName
         FROM dbo.DispatchRegister d
         INNER JOIN dbo.Products p ON p.ProductId = d.ProductId
         INNER JOIN dbo.Customers c ON c.CustomerId = d.CustomerId
         WHERE d.DispatchDate BETWEEN @StartDate AND @EndDate
           AND (@ProductId IS NULL OR d.ProductId = @ProductId)
           AND d.DeliveryStatus <> 'CANCELLED'
         ORDER BY d.DispatchDate DESC`,
        baseParams
      );
      rows = res.recordset.map((r) => ({
        ...r,
        DispatchDate: fmtDate(r.DispatchDate),
        QuantityMT: round(r.QuantityMT, 3),
        RatePerMT: round(r.RatePerMT, 2),
        TotalAmount: round(r.TotalAmount, 2),
      }));
      totals = {
        QuantityMT: round(rows.reduce((s, r) => s + r.QuantityMT, 0), 3),
        TotalAmount: round(rows.reduce((s, r) => s + r.TotalAmount, 0), 2),
      };
      break;
    }

    case 'sales-invoices': {
      reportTitle = 'Sales Invoices & Customer Receivables Report';
      columns = [
        { key: 'InvoiceNumber', label: 'Invoice #', width: 15 },
        { key: 'InvoiceDate', label: 'Date', width: 12 },
        { key: 'CustomerName', label: 'Customer', width: 24 },
        { key: 'SiteName', label: 'Site', width: 18 },
        { key: 'ProductDetails', label: 'Products', width: 26 },
        { key: 'LorryEmptyInCount', label: 'Empty In', width: 10, align: 'right' },
        { key: 'StockLorryOutCount', label: 'Stock Out', width: 10, align: 'right' },
        { key: 'TotalQuantityMT', label: 'Qty (MT)', width: 12, align: 'right' },
        { key: 'GrandTotal', label: 'Grand Total (INR)', width: 15, align: 'right' },
        { key: 'PaidTotal', label: 'Paid (INR)', width: 14, align: 'right' },
        { key: 'OutstandingBalance', label: 'Outstanding (INR)', width: 16, align: 'right' },
        { key: 'InvoiceStatus', label: 'Status', width: 12 },
      ];
      const res = await executeQuery(
        `SELECT si.*,
                (SELECT STRING_AGG(CAST(sii.ProductName + ' (' + CAST(CAST(sii.QuantityMT AS DECIMAL(14,3)) AS NVARCHAR(30)) + ')' AS NVARCHAR(MAX)), ', ')
                 FROM dbo.SalesInvoiceItems sii WHERE sii.SalesInvoiceId = si.SalesInvoiceId) AS ProductDetails
         FROM dbo.SalesInvoices si
         WHERE si.InvoiceDate BETWEEN @StartDate AND @EndDate
           AND si.InvoiceStatus <> 'CANCELLED'
         ORDER BY si.InvoiceDate DESC, si.SalesInvoiceId DESC`,
        baseParams
      );
      rows = res.recordset.map((r) => ({
        ...r,
        InvoiceDate: fmtDate(r.InvoiceDate),
        LorryEmptyInCount: Number(r.LorryEmptyInCount || 0),
        StockLorryOutCount: Number(r.StockLorryOutCount || 0),
        TotalQuantityMT: round(r.TotalQuantityMT, 3),
        GrandTotal: round(r.GrandTotal, 2),
        PaidTotal: round(Number(r.AdvanceAmount || 0) + Number(r.PaidAmount || 0), 2),
        OutstandingBalance: round(r.OutstandingBalance, 2),
      }));
      totals = {
        LorryEmptyInCount: rows.reduce((s, r) => s + r.LorryEmptyInCount, 0),
        StockLorryOutCount: rows.reduce((s, r) => s + r.StockLorryOutCount, 0),
        TotalQuantityMT: round(rows.reduce((s, r) => s + r.TotalQuantityMT, 0), 3),
        GrandTotal: round(rows.reduce((s, r) => s + r.GrandTotal, 0), 2),
        PaidTotal: round(rows.reduce((s, r) => s + r.PaidTotal, 0), 2),
        OutstandingBalance: round(rows.reduce((s, r) => s + r.OutstandingBalance, 0), 2),
      };
      break;
    }

    case 'product-weighments': {
      reportTitle = 'Product Weighbridge Weight & Cost Report';
      columns = [
        { key: 'SlipNumber', label: 'Slip #', width: 14 },
        { key: 'EntryDate', label: 'Date', width: 12 },
        { key: 'SiteName', label: 'Site Name', width: 20 },
        { key: 'AreaPlotLabel', label: 'Area / Plot', width: 18 },
        { key: 'PanNumber', label: 'Pan Number', width: 18 },
        { key: 'ProductName', label: 'Product', width: 16 },
        { key: 'WeightKg', label: 'Weight (KG)', width: 14, align: 'right' },
        { key: 'WeightMT', label: 'Weight (MT)', width: 14, align: 'right' },
        { key: 'RatePerMT', label: 'Rate/MT (INR)', width: 14, align: 'right' },
        { key: 'TotalCost', label: 'Total Cost (INR)', width: 16, align: 'right' },
      ];
      const res = await executeQuery(
        `SELECT pw.*
         FROM dbo.ProductWeighments pw
         WHERE pw.IsCancelled = 0
           AND pw.EntryDate BETWEEN @StartDate AND @EndDate
           AND (@SaltpanId IS NULL OR pw.SaltpanId = @SaltpanId)
           AND (@ProductId IS NULL OR pw.ProductId = @ProductId)
         ORDER BY pw.WeighedAt DESC`,
        baseParams
      );
      rows = res.recordset.map((r) => ({
        ...r,
        EntryDate: fmtDate(r.EntryDate),
        WeightKg: round(r.WeightKg, 3),
        WeightMT: round(r.WeightMT, 3),
        RatePerMT: round(r.RatePerMT, 2),
        TotalCost: round(r.TotalCost, 2),
      }));
      totals = {
        WeightKg: round(rows.reduce((s, r) => s + r.WeightKg, 0), 3),
        WeightMT: round(rows.reduce((s, r) => s + r.WeightMT, 0), 3),
        TotalCost: round(rows.reduce((s, r) => s + r.TotalCost, 0), 2),
      };
      break;
    }

    case 'operating-expense': {
      reportTitle = 'Operating Expense Report';
      columns = [
        { key: 'ExpenseNumber', label: 'Expense #', width: 15 },
        { key: 'ExpenseDate', label: 'Date', width: 12 },
        { key: 'CategoryName', label: 'Category', width: 20 },
        { key: 'PanNumber', label: 'Saltpan', width: 12 },
        { key: 'Description', label: 'Description', width: 28 },
        { key: 'PaymentMethod', label: 'Method', width: 14 },
        { key: 'Amount', label: 'Amount (INR)', width: 14, align: 'right' },
        { key: 'Status', label: 'Status', width: 12 },
      ];
      const res = await executeQuery(
        `SELECT er.*, ec.CategoryName, ISNULL(s.PanNumber, 'COMMON') AS PanNumber
         FROM dbo.ExpenseRegister er
         INNER JOIN dbo.ExpenseCategories ec ON ec.CategoryId = er.CategoryId
         LEFT JOIN dbo.Saltpans s ON s.SaltpanId = er.SaltpanId
         WHERE er.ExpenseDate BETWEEN @StartDate AND @EndDate
           AND (@SaltpanId IS NULL OR er.SaltpanId = @SaltpanId)
           AND er.Status <> 'REJECTED'
         ORDER BY er.ExpenseDate DESC`,
        baseParams
      );
      rows = res.recordset.map((r) => ({
        ...r,
        ExpenseDate: fmtDate(r.ExpenseDate),
        Amount: round(r.Amount, 2),
      }));
      totals = {
        Amount: round(rows.reduce((s, r) => s + r.Amount, 0), 2),
      };
      break;
    }

    case 'production-cost': {
      reportTitle = 'Production Cost per MT Report';
      columns = [
        { key: 'PanNumber', label: 'Pan Code', width: 12 },
        { key: 'PanName', label: 'Saltpan Name', width: 25 },
        { key: 'SaltProducedMT', label: 'Salt (MT)', width: 14, align: 'right' },
        { key: 'GypsumCollectedMT', label: 'Gypsum (MT)', width: 14, align: 'right' },
        { key: 'DirectExpenses', label: 'Direct Exp (INR)', width: 16, align: 'right' },
        { key: 'LabourWages', label: 'Labour Wages (INR)', width: 17, align: 'right' },
        { key: 'TotalCost', label: 'Total Cost (INR)', width: 16, align: 'right' },
        { key: 'CostPerMT', label: 'Cost/MT (INR)', width: 15, align: 'right' },
      ];
      const res = await executeQuery(
        `SELECT s.SaltpanId, s.PanNumber, s.PanName,
                ISNULL(sp.SaltMT, 0) AS SaltProducedMT,
                ISNULL(gy.GypMT, 0) AS GypsumCollectedMT,
                ISNULL(ex.ExpAmt, 0) AS DirectExpenses,
                ISNULL(la.WageAmt, 0) AS LabourWages
         FROM dbo.Saltpans s
         LEFT JOIN (
           SELECT SaltpanId, SUM(ProductionQuantityMT) AS SaltMT
           FROM dbo.SaltProduction WHERE ProductionDate BETWEEN @StartDate AND @EndDate AND Status <> 'REJECTED'
           GROUP BY SaltpanId
         ) sp ON sp.SaltpanId = s.SaltpanId
         LEFT JOIN (
           SELECT SaltpanId, SUM(CollectedQuantityMT) AS GypMT
           FROM dbo.GypsumEntries WHERE EntryDate BETWEEN @StartDate AND @EndDate AND Status <> 'REJECTED'
           GROUP BY SaltpanId
         ) gy ON gy.SaltpanId = s.SaltpanId
         LEFT JOIN (
           SELECT er.SaltpanId, SUM(er.Amount) AS ExpAmt
           FROM dbo.ExpenseRegister er INNER JOIN dbo.ExpenseCategories ec ON ec.CategoryId = er.CategoryId
           WHERE er.ExpenseDate BETWEEN @StartDate AND @EndDate AND er.Status <> 'REJECTED' AND ec.IsProductionExpense = 1
           GROUP BY er.SaltpanId
         ) ex ON ex.SaltpanId = s.SaltpanId
         LEFT JOIN (
           SELECT SaltpanId, SUM(CalculatedWage) AS WageAmt
           FROM dbo.LabourAttendance WHERE AttendanceDate BETWEEN @StartDate AND @EndDate AND Status <> 'REJECTED'
           GROUP BY SaltpanId
         ) la ON la.SaltpanId = s.SaltpanId
         WHERE s.IsActive = 1 AND (@SaltpanId IS NULL OR s.SaltpanId = @SaltpanId)
         ORDER BY s.PanNumber`,
        baseParams
      );
      rows = res.recordset.map((r) => {
        const totalCost = round(Number(r.DirectExpenses) + Number(r.LabourWages), 2);
        const totalMT = Number(r.SaltProducedMT);
        return {
          ...r,
          SaltProducedMT: round(r.SaltProducedMT, 3),
          GypsumCollectedMT: round(r.GypsumCollectedMT, 3),
          DirectExpenses: round(r.DirectExpenses, 2),
          LabourWages: round(r.LabourWages, 2),
          TotalCost: totalCost,
          CostPerMT: calculateCostPerMT(totalCost, totalMT),
        };
      });
      const sumSalt = round(rows.reduce((s, r) => s + r.SaltProducedMT, 0), 3);
      const sumCost = round(rows.reduce((s, r) => s + r.TotalCost, 0), 2);
      totals = {
        SaltProducedMT: sumSalt,
        GypsumCollectedMT: round(rows.reduce((s, r) => s + r.GypsumCollectedMT, 0), 3),
        DirectExpenses: round(rows.reduce((s, r) => s + r.DirectExpenses, 0), 2),
        LabourWages: round(rows.reduce((s, r) => s + r.LabourWages, 0), 2),
        TotalCost: sumCost,
        CostPerMT: calculateCostPerMT(sumCost, sumSalt),
      };
      break;
    }

    case 'monthly-performance':
    case 'monthly': {
      reportTitle = 'Monthly Saltpan Performance Report';
      columns = [
        { key: 'PanNumber', label: 'Pan Code', width: 11 },
        { key: 'PanName', label: 'Saltpan Name', width: 24 },
        { key: 'AreaAcres', label: 'Acres', width: 10, align: 'right' },
        { key: 'AreaHectares', label: 'Hectares', width: 11, align: 'right' },
        { key: 'SaltProducedMT', label: 'Salt (MT)', width: 13, align: 'right' },
        { key: 'SaltHarvestedMT', label: 'Harvested (MT)', width: 14, align: 'right' },
        { key: 'GypsumCollectedMT', label: 'Gypsum (MT)', width: 13, align: 'right' },
        { key: 'MonthlySaltTargetMT', label: 'Target (MT)', width: 13, align: 'right' },
        { key: 'TargetAchievementPct', label: 'Achieve %', width: 12, align: 'right' },
      ];
      const res = await executeQuery(
        `EXEC dbo.sp_GetProductionSummary @StartDate = @StartDate, @EndDate = @EndDate, @SaltpanId = @SaltpanId`,
        baseParams
      );
      rows = res.recordset.map((r) => ({
        ...r,
        AreaAcres: round(r.AreaAcres, 2),
        AreaHectares: round(r.AreaHectares, 2),
        SaltProducedMT: round(r.SaltProducedMT, 3),
        SaltHarvestedMT: round(r.SaltHarvestedMT, 3),
        GypsumCollectedMT: round(r.GypsumCollectedMT, 3),
        MonthlySaltTargetMT: round(r.MonthlySaltTargetMT, 3),
        TargetAchievementPct: round(r.TargetAchievementPct, 2),
      }));
      const totalSalt = round(rows.reduce((s, r) => s + r.SaltProducedMT, 0), 3);
      const totalTarget = round(rows.reduce((s, r) => s + r.MonthlySaltTargetMT, 0), 3);
      totals = {
        SaltProducedMT: totalSalt,
        SaltHarvestedMT: round(rows.reduce((s, r) => s + r.SaltHarvestedMT, 0), 3),
        GypsumCollectedMT: round(rows.reduce((s, r) => s + r.GypsumCollectedMT, 0), 3),
        MonthlySaltTargetMT: totalTarget,
        TargetAchievementPct: calculateTargetAchievement(totalSalt, totalTarget),
      };
      break;
    }

    case 'overall-management': {
      reportTitle = 'Overall Management Report for MD';
      columns = [
        { key: 'Metric', label: 'Operational / Financial Metric', width: 38 },
        { key: 'Scope', label: 'Period / Scope', width: 22 },
        { key: 'Value', label: 'Measured Value', width: 20, align: 'right' },
        { key: 'Unit', label: 'Unit', width: 14 },
      ];
      const summaryRes = await executeQuery(
        `SELECT
           (SELECT COUNT(*) FROM dbo.Saltpans WHERE IsActive = 1) AS TotalPans,
           (SELECT COUNT(*) FROM dbo.Saltpans WHERE IsActive = 1 AND Status = 'ACTIVE') AS ActivePans,
           (SELECT ISNULL(SUM(ProductionQuantityMT),0) FROM dbo.SaltProduction WHERE ProductionDate BETWEEN @StartDate AND @EndDate AND Status <> 'REJECTED') AS SaltProdMT,
           (SELECT ISNULL(SUM(CollectedQuantityMT),0) FROM dbo.GypsumEntries WHERE EntryDate BETWEEN @StartDate AND @EndDate AND Status <> 'REJECTED') AS GypsumMT,
           (SELECT ISNULL(SUM(QuantityMT),0) FROM dbo.DispatchRegister WHERE DispatchDate BETWEEN @StartDate AND @EndDate AND DeliveryStatus <> 'CANCELLED') AS DispatchedMT,
           (SELECT ISNULL(SUM(TotalAmount),0) FROM dbo.DispatchRegister WHERE DispatchDate BETWEEN @StartDate AND @EndDate AND DeliveryStatus <> 'CANCELLED') AS DispatchRevenue,
           (SELECT ISNULL(SUM(Amount),0) FROM dbo.ExpenseRegister WHERE ExpenseDate BETWEEN @StartDate AND @EndDate AND Status <> 'REJECTED') AS OperatingExpenses,
           (SELECT ISNULL(SUM(CalculatedWage),0) FROM dbo.LabourAttendance WHERE AttendanceDate BETWEEN @StartDate AND @EndDate AND Status <> 'REJECTED') AS LabourWages,
           (SELECT COUNT(*) FROM dbo.Approvals WHERE CurrentStatus IN ('SUBMITTED','UNDER_REVIEW','CORRECTION_REQUESTED')) AS PendingApprovals`,
        baseParams
      );
      const m = summaryRes.recordset[0];
      const costPerMt = calculateCostPerMT(m.OperatingExpenses, m.SaltProdMT);
      rows = [
        { Metric: 'Total Registered Saltpans', Scope: 'Master', Value: m.TotalPans, Unit: 'Pans' },
        { Metric: 'Active Operating Saltpans', Scope: 'Master', Value: m.ActivePans, Unit: 'Pans' },
        { Metric: 'Salt Production', Scope: `${startDate} to ${endDate}`, Value: round(m.SaltProdMT, 3), Unit: 'MT' },
        { Metric: 'Gypsum Collected', Scope: `${startDate} to ${endDate}`, Value: round(m.GypsumMT, 3), Unit: 'MT' },
        { Metric: 'Total Dispatched Quantity', Scope: `${startDate} to ${endDate}`, Value: round(m.DispatchedMT, 3), Unit: 'MT' },
        { Metric: 'Dispatch Sales Value', Scope: `${startDate} to ${endDate}`, Value: round(m.DispatchRevenue, 2), Unit: 'INR' },
        { Metric: 'Operating Expenses', Scope: `${startDate} to ${endDate}`, Value: round(m.OperatingExpenses, 2), Unit: 'INR' },
        { Metric: 'Labour Wage Cost', Scope: `${startDate} to ${endDate}`, Value: round(m.LabourWages, 2), Unit: 'INR' },
        { Metric: 'Production Cost per MT (Salt)', Scope: `${startDate} to ${endDate}`, Value: costPerMt, Unit: 'INR/MT' },
        { Metric: 'Pending Approvals & Corrections', Scope: 'Current Queue', Value: m.PendingApprovals, Unit: 'Items' },
      ];
      break;
    }

    default:
      throw new ApiError(400, `Unknown report type: ${reportType}`);
  }

  return {
    orgName,
    reportType,
    reportTitle,
    dateRangeText: `${startDate} to ${endDate}`,
    saltpanScopeText,
    columns,
    rows,
    totals,
    preparedBy: user.fullName,
    verifiedBy: 'Operations Manager',
    approvedBy: 'Managing Director',
  };
}

module.exports = { buildReportData };
