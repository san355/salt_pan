const { executeQuery, sql } = require('../config/db');
const { createNotification } = require('../utils/notificationHelper');

/**
 * Remind assigned Supervisors once every 7 days when a pan's 7-day Interval Entry
 * (Entry Date, Length, Width, Temperature) is due or overdue.
 */
async function syncSevenDayIntervalReminders() {
  const duePans = await executeQuery(`
    SELECT s.SaltpanId, s.PanNumber, s.PanName, s.Location,
           s.LastIntervalEntryDate, s.NextIntervalDueDate
    FROM dbo.Saltpans s
    WHERE s.IsActive = 1
      AND s.PlotId IS NOT NULL
      AND s.PanCategory IN ('PATTHY', 'THEPPAM')
      AND (
        (s.NextIntervalDueDate IS NOT NULL AND s.NextIntervalDueDate <= CAST(GETDATE() AS DATE))
        OR (s.LastIntervalEntryDate IS NULL AND DATEDIFF(DAY, CAST(s.CreatedAt AS DATE), CAST(GETDATE() AS DATE)) >= 7)
      )
  `);

  for (const pan of duePans.recordset) {
    const recent = await executeQuery(
      `SELECT TOP 1 NotificationId
       FROM dbo.Notifications
       WHERE RelatedModule = 'PanIntervalReminder'
         AND RelatedRecordId = @SaltpanId
         AND CreatedAt >= DATEADD(DAY, -7, SYSUTCDATETIME())`,
      [{ name: 'SaltpanId', type: sql.Int, value: pan.SaltpanId }]
    );
    if (recent.recordset[0]) continue;

    const assignedRes = await executeQuery(
      `SELECT DISTINCT u.UserId
       FROM dbo.UserSaltpanAssignments usa
       INNER JOIN dbo.Users u ON u.UserId = usa.UserId
       INNER JOIN dbo.Roles r ON r.RoleId = u.RoleId
       WHERE usa.IsActive = 1 AND u.IsActive = 1 AND r.RoleName = 'SUPERVISOR'
         AND (usa.SaltpanId = @SaltpanId
              OR usa.SaltpanId IN (
                SELECT lp.SaltpanId FROM dbo.LocationPlots lp
                INNER JOIN dbo.Saltpans s2 ON s2.PlotId = lp.PlotId
                WHERE s2.SaltpanId = @SaltpanId AND lp.SaltpanId IS NOT NULL
              ))`,
      [{ name: 'SaltpanId', type: sql.Int, value: pan.SaltpanId }]
    );

    const lastStr = pan.LastIntervalEntryDate
      ? `Last interval entry: ${new Date(pan.LastIntervalEntryDate).toISOString().slice(0, 10)}.`
      : '7 days elapsed since pan setup.';
    const title = `7-Day Interval Entry Reminder — ${pan.PanNumber}`;
    const message = `Please submit the 7-day Interval Entry (Length, Width, Temperature) for ${pan.Location || ''} ${pan.PanNumber} (${pan.PanName}). ${lastStr}`.trim();

    if (assignedRes.recordset.length > 0) {
      for (const sup of assignedRes.recordset) {
        await createNotification({
          userId: sup.UserId,
          title,
          message,
          notificationType: 'ALERT',
          relatedModule: 'PanIntervalReminder',
          relatedRecordId: pan.SaltpanId,
        });
      }
    } else {
      await createNotification({
        roleTarget: 'SUPERVISOR',
        title,
        message,
        notificationType: 'ALERT',
        relatedModule: 'PanIntervalReminder',
        relatedRecordId: pan.SaltpanId,
      });
    }
  }
}

module.exports = { syncSevenDayIntervalReminders };
