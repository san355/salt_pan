const { executeQuery, withTransaction, sql } = require('../config/db');
const { round } = require('../utils/calculations');

function toIsoDate(d) {
  return new Date(d).toISOString().slice(0, 10);
}

/**
 * Recompute and persist dbo.DailySalaryLedger chronologically up to targetDate,
 * carrying each day's NewPendingBalance forward as the next day's OldPendingBalance.
 */
async function syncDailySalaryLedger(targetDateIso = null) {
  const today = targetDateIso || new Date().toISOString().slice(0, 10);

  return withTransaction(async (tx, s) => {
    const wagesRes = await new s.Request(tx)
      .input('Today', s.Date, today)
      .query(`
        SELECT CONVERT(VARCHAR(10), AttendanceDate, 120) AS Dt,
               ISNULL(SUM(CalculatedWage), 0) AS Wages
        FROM dbo.LabourAttendance
        WHERE Status <> 'REJECTED' AND AttendanceDate <= @Today
        GROUP BY AttendanceDate
      `);
    const payRes = await new s.Request(tx)
      .input('Today', s.Date, today)
      .query(`
        SELECT CONVERT(VARCHAR(10), PaymentDate, 120) AS Dt,
               ISNULL(SUM(AmountPaid), 0) AS Paid
        FROM dbo.WorkerSalaryPayments
        WHERE PaymentDate <= @Today
        GROUP BY PaymentDate
      `);

    const wageMap = new Map(wagesRes.recordset.map((r) => [r.Dt, Number(r.Wages || 0)]));
    const payMap = new Map(payRes.recordset.map((r) => [r.Dt, Number(r.Paid || 0)]));

    const allDates = [...new Set([...wageMap.keys(), ...payMap.keys(), today])].sort();
    const minDate = allDates[0] || today;

    // Build contiguous calendar days from minDate to today (capped reasonably if ancient data)
    const startDt = new Date(`${minDate}T00:00:00Z`);
    const endDt = new Date(`${today}T00:00:00Z`);
    const days = [];
    for (let cur = new Date(startDt); cur <= endDt; cur.setUTCDate(cur.getUTCDate() + 1)) {
      days.push(toIsoDate(cur));
    }

    let runningPending = 0;
    let cumulativeWages = 0;
    let cumulativeSent = 0;
    let todaySummary = null;

    for (const dt of days) {
      const oldBal = round(runningPending, 2);
      const earned = round(wageMap.get(dt) || 0, 2);
      const sent = round(payMap.get(dt) || 0, 2);
      const newBal = round(oldBal + earned - sent, 2);

      cumulativeWages = round(cumulativeWages + earned, 2);
      cumulativeSent = round(cumulativeSent + sent, 2);
      runningPending = newBal;

      await new s.Request(tx)
        .input('LedgerDate', s.Date, dt)
        .input('OldPendingBalance', s.Decimal(14, 2), oldBal)
        .input('TodayWagesEarned', s.Decimal(14, 2), earned)
        .input('TodaySalarySent', s.Decimal(14, 2), sent)
        .input('NewPendingBalance', s.Decimal(14, 2), newBal)
        .input('TotalCumulativeWages', s.Decimal(14, 2), cumulativeWages)
        .input('TotalCumulativeSalarySent', s.Decimal(14, 2), cumulativeSent)
        .query(`
          MERGE dbo.DailySalaryLedger AS tgt
          USING (SELECT @LedgerDate AS LedgerDate) AS src
          ON tgt.LedgerDate = src.LedgerDate
          WHEN MATCHED THEN
            UPDATE SET
              OldPendingBalance = @OldPendingBalance,
              TodayWagesEarned = @TodayWagesEarned,
              TodaySalarySent = @TodaySalarySent,
              NewPendingBalance = @NewPendingBalance,
              TotalCumulativeWages = @TotalCumulativeWages,
              TotalCumulativeSalarySent = @TotalCumulativeSalarySent,
              UpdatedAt = SYSUTCDATETIME()
          WHEN NOT MATCHED THEN
            INSERT (LedgerDate, OldPendingBalance, TodayWagesEarned, TodaySalarySent, NewPendingBalance, TotalCumulativeWages, TotalCumulativeSalarySent)
            VALUES (@LedgerDate, @OldPendingBalance, @TodayWagesEarned, @TodaySalarySent, @NewPendingBalance, @TotalCumulativeWages, @TotalCumulativeSalarySent);
        `);

      if (dt === today) {
        todaySummary = {
          ledgerDate: dt,
          oldBalance: oldBal,
          todayWagesEarned: earned,
          todaySalarySent: sent,
          newBalance: newBal,
          totalCumulativeWages: cumulativeWages,
          totalCumulativeSalarySent: cumulativeSent,
        };
      }
    }

    return todaySummary || {
      ledgerDate: today,
      oldBalance: 0,
      todayWagesEarned: 0,
      todaySalarySent: 0,
      newBalance: 0,
      totalCumulativeWages: 0,
      totalCumulativeSalarySent: 0,
    };
  });
}

async function getRecentSalaryLedger(limit = 30) {
  const res = await executeQuery(
    `SELECT TOP (@Limit)
       LedgerId, LedgerDate, OldPendingBalance, TodayWagesEarned, TodaySalarySent,
       NewPendingBalance, TotalCumulativeWages, TotalCumulativeSalarySent, UpdatedAt
     FROM dbo.DailySalaryLedger
     ORDER BY LedgerDate DESC`,
    [{ name: 'Limit', type: sql.Int, value: limit }]
  );
  return res.recordset;
}

module.exports = {
  syncDailySalaryLedger,
  getRecentSalaryLedger,
};
