const { executeQuery } = require('../config/db');

/**
 * Bulk-insert (set-based, single round-trip) 7-day Interval Entry reminders
 * for active Patthy/Theppam pans whose interval measurement is due.
 */
async function syncSevenDayIntervalReminders() {
  await executeQuery(`
    ;WITH DuePans AS (
      SELECT s.SaltpanId, s.PanNumber, s.PanName, s.Location, s.PlotId, s.LastIntervalEntryDate
      FROM dbo.Saltpans s
      WHERE s.IsActive = 1
        AND s.PlotId IS NOT NULL
        AND s.PanCategory IN ('PATTHY', 'THEPPAM')
        AND (
          (s.NextIntervalDueDate IS NOT NULL AND s.NextIntervalDueDate <= CAST(GETDATE() AS DATE))
          OR (s.LastIntervalEntryDate IS NULL AND DATEDIFF(DAY, CAST(s.CreatedAt AS DATE), CAST(GETDATE() AS DATE)) >= 7)
        )
        AND NOT EXISTS (
          SELECT 1
          FROM dbo.Notifications n
          WHERE n.RelatedModule = 'PanIntervalReminder'
            AND n.RelatedRecordId = s.SaltpanId
            AND n.CreatedAt >= DATEADD(DAY, -7, SYSUTCDATETIME())
        )
    ),
    PanSupervisors AS (
      SELECT DISTINCT
        dp.SaltpanId,
        dp.PanNumber,
        dp.PanName,
        dp.Location,
        dp.LastIntervalEntryDate,
        u.UserId AS SupervisorUserId
      FROM DuePans dp
      LEFT JOIN dbo.LocationPlots lp ON lp.PlotId = dp.PlotId
      LEFT JOIN dbo.UserSaltpanAssignments usa
        ON usa.IsActive = 1
       AND (usa.SaltpanId = dp.SaltpanId OR (lp.SaltpanId IS NOT NULL AND usa.SaltpanId = lp.SaltpanId))
      LEFT JOIN dbo.Users u ON u.UserId = usa.UserId AND u.IsActive = 1
      LEFT JOIN dbo.Roles r ON r.RoleId = u.RoleId AND r.RoleName = 'SUPERVISOR'
      WHERE r.RoleName = 'SUPERVISOR' OR u.UserId IS NULL
    )
    INSERT INTO dbo.Notifications (UserId, RoleTarget, Title, Message, NotificationType, RelatedModule, RelatedRecordId)
    SELECT
      SupervisorUserId,
      CASE WHEN SupervisorUserId IS NULL THEN 'SUPERVISOR' ELSE NULL END,
      LEFT('7-Day Interval Entry Reminder — ' + PanNumber, 150),
      LEFT(
        'Please submit the 7-day Interval Entry (Length, Width, Temperature) for '
        + ISNULL(Location + ' ', '') + PanNumber + ' (' + PanName + '). '
        + CASE WHEN LastIntervalEntryDate IS NOT NULL
               THEN 'Last interval entry: ' + CONVERT(VARCHAR(10), LastIntervalEntryDate, 120) + '.'
               ELSE '7 days elapsed since pan setup.'
          END, 500
      ),
      'ALERT',
      'PanIntervalReminder',
      SaltpanId
    FROM PanSupervisors;
  `);
}

module.exports = { syncSevenDayIntervalReminders };
