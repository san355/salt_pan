const { buildReportData } = require('../services/reportService');
const { generateExcelBuffer, generatePdfBuffer } = require('../utils/reportGenerator');
const ApiError = require('../utils/apiError');

const MANAGER_MD_ONLY_REPORTS = new Set([
  'stock',
  'dispatch',
  'sales-invoices',
  'operating-expense',
  'production-cost',
  'monthly-performance',
  'overall-management',
]);
const MD_ONLY_REPORTS = new Set(['overall-management']);

async function handleReport(reportType, req, res, next) {
  try {
    if (MD_ONLY_REPORTS.has(reportType) && req.user.role !== 'MD') {
      throw new ApiError(403, `Role ${req.user.role} does not have access to ${reportType} report`);
    }
    if (MANAGER_MD_ONLY_REPORTS.has(reportType) && req.user.role === 'SUPERVISOR') {
      throw new ApiError(403, `Role ${req.user.role} does not have access to ${reportType} report`);
    }

    const format = (req.query.format || 'json').toLowerCase();
    const reportData = await buildReportData(reportType, req.query, req.user);

    if (format === 'xlsx' || format === 'excel') {
      const buf = await generateExcelBuffer(reportData);
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="SBM_${reportType}_report.xlsx"`);
      return res.send(Buffer.from(buf));
    }

    if (format === 'pdf') {
      const buf = await generatePdfBuffer(reportData);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="SBM_${reportType}_report.pdf"`);
      return res.send(buf);
    }

    return res.json({ success: true, data: reportData });
  } catch (err) {
    return next(err);
  }
}

async function getReportByType(req, res, next) {
  return handleReport(req.params.reportType, req, res, next);
}

async function getDailyReport(req, res, next) {
  return handleReport('daily-saltpan', req, res, next);
}

async function getMonthlyReport(req, res, next) {
  return handleReport('monthly-performance', req, res, next);
}

async function getProductionReport(req, res, next) {
  return handleReport('salt-production', req, res, next);
}

module.exports = {
  getReportByType,
  getDailyReport,
  getMonthlyReport,
  getProductionReport,
};
