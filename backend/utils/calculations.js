const { CONVERSION, ATTENDANCE_MULTIPLIERS } = require('../models/constants');

function round(value, decimals = 2) {
  const num = Number(value || 0);
  if (Number.isNaN(num)) return 0;
  const factor = Math.pow(10, decimals);
  return Math.round((num + Number.EPSILON) * factor) / factor;
}

function acresToHectares(acres) {
  return round(Number(acres || 0) * CONVERSION.ACRES_TO_HECTARES, 4);
}

function hectaresToAcres(hectares) {
  return round(Number(hectares || 0) * CONVERSION.HECTARES_TO_ACRES, 4);
}

function calculateTargetAchievement(actual, target) {
  const t = Number(target || 0);
  if (t <= 0) return 0;
  return round((Number(actual || 0) / t) * 100, 2);
}

function calculateWaterBalance({ opening = 0, intake = 0, outflow = 0, losses = 0 }) {
  return round(Number(opening) + Number(intake) - Number(outflow) - Number(losses), 2);
}

function calculateStockClosing({ opening = 0, production = 0, receipts = 0, dispatch = 0, adjustments = 0 }) {
  return round(Number(opening) + Number(production) + Number(receipts) - Number(dispatch) - Number(adjustments), 3);
}

function calculateWage(attendanceStatus, dailyWageRate) {
  const mult = ATTENDANCE_MULTIPLIERS[attendanceStatus] ?? 0;
  return {
    multiplier: mult,
    wage: round(mult * Number(dailyWageRate || 0), 2),
  };
}

function calculateCostPerMT(totalRelevantExpenses, actualProductionMT) {
  const qty = Number(actualProductionMT || 0);
  if (qty <= 0) return 0;
  return round(Number(totalRelevantExpenses || 0) / qty, 2);
}

module.exports = {
  round,
  acresToHectares,
  hectaresToAcres,
  calculateTargetAchievement,
  calculateWaterBalance,
  calculateStockClosing,
  calculateWage,
  calculateCostPerMT,
};
