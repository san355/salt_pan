const { getPool, sql } = require('../config/db');
const { triggerAlert, retryPendingAlerts } = require('../services/alertService');
const { generateWeeklyAssignmentsInternal, getIsoWeekKey } = require('../controllers/auditController');
const { createNotification } = require('../utils/notificationHelper');
const { syncDailySalaryLedger } = require('./salaryLedgerService');
const { syncMachineMaintenanceAndSubstituteAlerts } = require('./machineAlertService');
const { syncSevenDayIntervalReminders } = require('./panIntervalReminderService');
const { syncMonthlyPipeReminders } = require('./panPipeReminderService');
const { syncSaltHarvestAlerts } = require('./saltHarvestService');

let schedulerHandle = null;

/**
 * Background maintenance job:
 * 1. Auto-generates weekly audit assignments for the current ISO week.
 * 2. Marks past-due PENDING/IN_PROGRESS assignments OVERDUE and emits MISSED_AUDIT alerts.
 * 3. Checks active PanProductionCycles exceeding max cycle days without harvest confirmation.
 * 4. Retries any failed/pending AlertEvents.
 */
async function runBackgroundChecks() {
  try {
    const pool = await getPool();
    const weekKey = getIsoWeekKey();
    await generateWeeklyAssignmentsInternal(weekKey);

    // 1. Overdue weekly audits
    const overdueRes = await pool.request().query(`
      UPDATE dbo.AuditAssignments
      SET Status = 'OVERDUE', UpdatedAt = SYSUTCDATETIME()
      OUTPUT INSERTED.AssignmentId, INSERTED.SiteId, INSERTED.AreaId, INSERTED.PanId, INSERTED.WeekKey, INSERTED.DueDate
      WHERE Status IN ('PENDING', 'IN_PROGRESS')
        AND DueDate < CAST(GETDATE() AS DATE)
    `);
    for (const oa of overdueRes.recordset) {
      await triggerAlert({
        alertKey: `MISSED_AUDIT_${oa.AssignmentId}`,
        alertType: 'MISSED_AUDIT',
        severity: 'HIGH',
        siteId: oa.SiteId,
        areaId: oa.AreaId,
        panId: oa.PanId,
        title: `Overdue Weekly Audit (${oa.WeekKey})`,
        message: `Weekly audit assignment #${oa.AssignmentId} missed due date (${String(oa.DueDate).slice(0, 10)}).`,
        sourceModule: 'AuditAssignments',
        sourceRecordId: oa.AssignmentId,
      });
    }

    // 2. Overdue harvesting cycle reviews
    const cycleRes = await pool.request().query(`
      SELECT c.CycleId, c.PanId, c.CycleNumber, c.FirstFillingDate, c.TargetCycleDaysMax,
             p.PanCode, p.SiteId, p.AreaId,
             DATEDIFF(DAY, c.FirstFillingDate, CAST(GETDATE() AS DATE)) AS DaysElapsed
      FROM dbo.PanProductionCycles c
      INNER JOIN dbo.Pans p ON p.PanId = c.PanId
      WHERE c.SupervisorConfirmedHarvest = 0
        AND c.CycleStatus NOT IN ('COMPLETED', 'HARVESTING')
        AND c.FirstFillingDate IS NOT NULL
        AND DATEDIFF(DAY, c.FirstFillingDate, CAST(GETDATE() AS DATE)) > c.TargetCycleDaysMax
    `);
    for (const cy of cycleRes.recordset) {
      await triggerAlert({
        alertKey: `OVERDUE_HARVEST_${cy.CycleId}_${new Date().toISOString().slice(0, 10)}`,
        alertType: 'OVERDUE_HARVEST',
        severity: 'MEDIUM',
        siteId: cy.SiteId,
        areaId: cy.AreaId,
        panId: cy.PanId,
        title: `Overdue Harvest Review (${cy.PanCode})`,
        message: `Cycle #${cy.CycleNumber} on ${cy.PanCode} has reached ${cy.DaysElapsed} days since filling (target ${cy.TargetCycleDaysMax} days) awaiting supervisor harvest confirmation.`,
        sourceModule: 'PanProductionCycles',
        sourceRecordId: cy.CycleId,
      });
    }

    // 3. Notify assigned Supervisors when a plot reaches its 15-day harvest reminder.
    const panCycles = await pool.request().query(`
      SELECT hc.CycleId, hc.PlotId, hc.StartDate, lp.LocationCode, lp.PlotName,
             lp.SaltpanId,
             DATEDIFF(DAY, hc.StartDate, CAST(GETDATE() AS DATE)) AS DaysElapsed
      FROM dbo.PanHarvestCycles hc
      INNER JOIN dbo.LocationPlots lp ON lp.PlotId = hc.PlotId
      WHERE hc.HarvestConfirmedAt IS NULL
        AND hc.ReminderSentAt IS NULL
        AND DATEDIFF(DAY, hc.StartDate, CAST(GETDATE() AS DATE)) >= 15
    `);
    for (const cycle of panCycles.recordset) {
      try {
        const assigned = await pool.request()
          .input('SaltpanId', sql.Int, cycle.SaltpanId)
          .query(`
            SELECT DISTINCT u.UserId
            FROM dbo.UserSaltpanAssignments usa
            INNER JOIN dbo.Users u ON u.UserId = usa.UserId
            INNER JOIN dbo.Roles r ON r.RoleId = u.RoleId
            WHERE usa.SaltpanId = @SaltpanId AND usa.IsActive = 1
              AND u.IsActive = 1 AND r.RoleName = 'SUPERVISOR'
          `);
        if (!assigned.recordset.length) continue;

        for (const supervisor of assigned.recordset) {
          await createNotification({
            userId: supervisor.UserId,
            title: `Harvest reminder — ${cycle.LocationCode} / ${cycle.PlotName}`,
            message: `This pan has been at the harvest temperature threshold for ${cycle.DaysElapsed} days. Please review and record harvesting.`,
            notificationType: 'HARVEST_REMINDER',
            relatedModule: 'PanHarvestCycles',
            relatedRecordId: Number(cycle.CycleId),
          });
        }
        await pool.request()
          .input('CycleId', sql.BigInt, cycle.CycleId)
          .query(`UPDATE dbo.PanHarvestCycles SET ReminderSentAt = SYSUTCDATETIME(), UpdatedAt = SYSUTCDATETIME() WHERE CycleId = @CycleId`);
      } catch (err) {
        console.error(`[Harvest Reminder Warning] Cycle ${cycle.CycleId}:`, err.message);
      }
    }

    // 4. Sync daily worker salary ledger automatically
    await syncDailySalaryLedger();

    // 5. Evaluate machinery maintenance reminders, overdue escalations & zero-substitute MD alerts
    await syncMachineMaintenanceAndSubstituteAlerts();

    // 6. Evaluate 7-day Interval Pan Entry reminders for supervisors
    await syncSevenDayIntervalReminders();

    // 7. Evaluate Monthly Pipe Photo reminders for supervisors
    await syncMonthlyPipeReminders();

    // 8. Evaluate automatic 15-day Salt Harvesting cycle due & overdue alerts
    await syncSaltHarvestAlerts();

    // 9. Retry pending alert deliveries
    await retryPendingAlerts();
  } catch (err) {
    console.error('[Background Scheduler Warning]', err.message);
  }
}

function startBackgroundScheduler() {
  if (schedulerHandle) return;
  setTimeout(() => runBackgroundChecks(), 5000);
  schedulerHandle = setInterval(() => runBackgroundChecks(), 15 * 60 * 1000);
}

function stopBackgroundScheduler() {
  if (schedulerHandle) {
    clearInterval(schedulerHandle);
    schedulerHandle = null;
  }
}

module.exports = {
  runBackgroundChecks,
  startBackgroundScheduler,
  stopBackgroundScheduler,
};
