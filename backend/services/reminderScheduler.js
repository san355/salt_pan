const { getPool, sql } = require('../config/db');

/**
 * Checks active CrystallizerCycles that have reached or passed their 15-day ReminderDate,
 * updates their status to DUE FOR REVIEW / OVERDUE, and records daily reminders
 * without duplicating reminders for the same cycle, date, and role.
 */
async function runCrystallizerReminderCheck() {
  try {
    const pool = await getPool();
    const today = new Date().toISOString().slice(0, 10);

    // 1. Update status for cycles reaching day 15 or overdue
    await pool.request()
      .input('today', sql.Date, today)
      .query(`
        UPDATE dbo.CrystallizerCycles
        SET CycleStatus = CASE
              WHEN ReminderDate < @today THEN 'OVERDUE'
              ELSE 'DUE FOR REVIEW'
            END,
            UpdatedAt = SYSUTCDATETIME()
        WHERE CycleStatus IN ('CYCLE ACTIVE', 'DUE FOR REVIEW')
          AND ReminderDate <= @today;
      `);

    // 2. Fetch cycles needing today's reminder
    const dueCycles = await pool.request()
      .input('today', sql.Date, today)
      .query(`
        SELECT c.CycleId, c.StartingDegree, c.ActualStartDate, c.ReminderDate,
               cr.PanNumber AS CrystallizerPanNumber, cr.Location,
               pt.PanNumber AS PatthyPanNumber
        FROM dbo.CrystallizerCycles c
        INNER JOIN dbo.Saltpans cr ON c.CrystallizerPanId = cr.SaltpanId
        INNER JOIN dbo.Saltpans pt ON c.PatthyPanId = pt.SaltpanId
        WHERE c.CycleStatus IN ('DUE FOR REVIEW', 'OVERDUE')
          AND c.ReminderDate <= @today;
      `);

    const roles = ['SUPERVISOR', 'MANAGER', 'MD'];
    for (const c of dueCycles.recordset) {
      const startStr = new Date(c.ActualStartDate).toISOString().slice(0, 10);
      const msg = `CRYSTALLIZER 15-DAY REMINDER: The crystallizer cycle for ${c.Location} / ${c.CrystallizerPanNumber} / ${c.PatthyPanNumber} has reached its 15-day review date. Starting Degree: ${c.StartingDegree}° Bé. Starting Date: ${startStr}. Please inspect the pan, verify salt formation and update the harvesting status.`;

      for (const role of roles) {
        await pool.request()
          .input('CycleId', sql.Int, c.CycleId)
          .input('ReminderDate', sql.Date, today)
          .input('RecipientRole', sql.NVarChar(30), role)
          .input('Message', sql.NVarChar(1000), msg)
          .query(`
            IF NOT EXISTS (
              SELECT 1 FROM dbo.CrystallizerCycleReminders
              WHERE CycleId = @CycleId AND ReminderDate = @ReminderDate AND RecipientRole = @RecipientRole
            )
            INSERT INTO dbo.CrystallizerCycleReminders (CycleId, ReminderDate, RecipientRole, Message)
            VALUES (@CycleId, @ReminderDate, @RecipientRole, @Message);
          `);
      }
    }
    // 3. Check Patthy pans within 2 days of (or past) their 15-day Water Supply Harvest Date and remind Supervisor
    const patthyDue = await pool.request().query(`
      SELECT SaltpanId, PanNumber, Location, WaterSuppliedDate, ExpectedHarvestDate
      FROM dbo.Saltpans
      WHERE IsActive = 1 AND PanCategory = 'PATTHY' AND WaterSupplyDone = 1
        AND ExpectedHarvestDate IS NOT NULL
        AND DATEDIFF(DAY, CAST(GETDATE() AS DATE), ExpectedHarvestDate) <= 2;
    `);
    for (const p of patthyDue.recordset) {
      const supStr = new Date(p.WaterSuppliedDate).toISOString().slice(0, 10);
      const harvStr = new Date(p.ExpectedHarvestDate).toISOString().slice(0, 10);
      const msg = `PATTHY SALT HARVEST REMINDER: ${p.Location} / ${p.PanNumber} (Water supplied: ${supStr}). 15-day Salt Harvest Date is ${harvStr}. Please inspect and harvest salt.`;
      await pool.request()
        .input('SaltpanId', sql.Int, p.SaltpanId)
        .input('Title', sql.NVarChar(200), 'Patthy Salt Harvest Reminder (15 Days)')
        .input('Message', sql.NVarChar(1000), msg)
        .query(`
          IF NOT EXISTS (
            SELECT 1 FROM dbo.Notifications
            WHERE RelatedModule = 'Saltpans' AND RelatedRecordId = @SaltpanId
              AND NotificationType = 'PATTHY_HARVEST_REMINDER'
              AND CAST(CreatedAt AS DATE) = CAST(GETDATE() AS DATE)
          )
          INSERT INTO dbo.Notifications (RoleTarget, Title, Message, NotificationType, RelatedModule, RelatedRecordId)
          VALUES ('SUPERVISOR', @Title, @Message, 'PATTHY_HARVEST_REMINDER', 'Saltpans', @SaltpanId);
        `);
    }
  } catch (err) {
    // Non-fatal background check; log and continue
    console.error('[ReminderScheduler] Error:', err.message);
  }
}

function startReminderScheduler() {
  // Run once 10 seconds after startup, then every 6 hours
  setTimeout(runCrystallizerReminderCheck, 10000);
  setInterval(runCrystallizerReminderCheck, 6 * 60 * 60 * 1000);
}

module.exports = { startReminderScheduler, runCrystallizerReminderCheck };
