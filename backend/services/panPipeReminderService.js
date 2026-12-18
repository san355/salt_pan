const { executeQuery, sql } = require('../config/db');

/**
 * Bulk-insert (set-based, single round-trip) monthly reminders for active pans
 * that either have no pipe inspection in the current month (YYYY-MM)
 * or whose latest inspection status is DIRTY.
 * Also sets PanCategory check so individual Patthy & Theppam pans are reminded cleanly.
 */
async function syncMonthlyPipeReminders() {
  const monthKey = new Date().toISOString().slice(0, 7); // YYYY-MM

  await executeQuery(
    `
    ;WITH DuePans AS (
      SELECT s.SaltpanId, s.PanNumber, s.PanName, s.Location, s.PlotId, s.LatestPipeCondition
      FROM dbo.Saltpans s
      WHERE s.IsActive = 1
        AND s.PlotId IS NOT NULL
        AND s.PanCategory IN ('PATTHY', 'THEPPAM')
        AND (
          s.LastPipeInspectionDate IS NULL
          OR CONVERT(CHAR(7), s.LastPipeInspectionDate, 120) < @MonthKey
          OR s.LatestPipeCondition = 'DIRTY'
        )
        AND NOT EXISTS (
          SELECT 1
          FROM dbo.Notifications n
          WHERE n.RelatedModule = 'PanPipeMonthlyReminder'
            AND n.RelatedRecordId = s.SaltpanId
            AND CONVERT(CHAR(7), n.CreatedAt, 120) = @MonthKey
        )
    ),
    PanSupervisors AS (
      SELECT DISTINCT
        dp.SaltpanId,
        dp.PanNumber,
        dp.PanName,
        dp.Location,
        dp.LatestPipeCondition,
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
      LEFT(
        CASE WHEN LatestPipeCondition = 'DIRTY'
             THEN 'Clean & Re-Upload Pipe Photo — ' + PanNumber
             ELSE 'Monthly Pipe Photo Reminder — ' + PanNumber
        END, 150
      ),
      LEFT(
        CASE WHEN LatestPipeCondition = 'DIRTY'
             THEN 'Pipe for ' + ISNULL(Location + ' ', '') + PanNumber + ' (' + PanName + ') was detected DIRTY. Please clean the pipe and upload a new photo.'
             ELSE 'Monthly reminder (' + @MonthKey + '): Please upload the pipe photo for ' + ISNULL(Location + ' ', '') + PanNumber + ' (' + PanName + ') for AI cleanliness check.'
        END, 500
      ),
      'ALERT',
      'PanPipeMonthlyReminder',
      SaltpanId
    FROM PanSupervisors;
    `,
    [{ name: 'MonthKey', type: sql.Char(7), value: monthKey }]
  );
}

module.exports = { syncMonthlyPipeReminders };
