const { executeQuery } = require('../config/db');

/**
 * Bulk-insert (set-based, single round-trip) 7-day Interval Entry reminders
 * for active Patthy/Theppam pans whose interval measurement is due.
 */
async function syncSevenDayIntervalReminders() {
  const measRes = await executeQuery(`
    SELECT TOP 1 SettingValue FROM dbo.ReportSettings WHERE SettingKey = 'MEASUREMENT_PERIOD_DAYS'
  `);
  const measDays = Math.max(1, parseInt(measRes.recordset[0]?.SettingValue || '7', 10) || 7);

  await executeQuery(`
    ;WITH DuePans AS (
      SELECT s.SaltpanId, s.PanNumber, s.PanName, s.Location, s.PlotId, s.LastIntervalEntryDate
      FROM dbo.Saltpans s
      WHERE s.IsActive = 1
        AND s.PlotId IS NOT NULL
        AND s.PanCategory IN ('PATTHY', 'THEPPAM')
        AND (
          (s.NextIntervalDueDate IS NOT NULL AND s.NextIntervalDueDate <= CAST(GETDATE() AS DATE))
          OR (s.LastIntervalEntryDate IS NULL AND DATEDIFF(DAY, CAST(s.CreatedAt AS DATE), CAST(GETDATE() AS DATE)) >= @MeasDays)
        )
        AND NOT EXISTS (
          SELECT 1
          FROM dbo.Notifications n
          WHERE n.RelatedModule = 'PanIntervalReminder'
            AND n.RelatedRecordId = s.SaltpanId
            AND n.CreatedAt >= DATEADD(DAY, -@MeasDays, SYSUTCDATETIME())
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
      LEFT(CAST(@MeasDays AS NVARCHAR(10)) + '-Day Interval Entry Reminder — ' + PanNumber, 150),
      LEFT(
        'Please submit the ' + CAST(@MeasDays AS NVARCHAR(10)) + '-day Interval Entry (Length, Width) for '
        + ISNULL(Location + ' ', '') + PanNumber + ' (' + PanName + '). '
        + CASE WHEN LastIntervalEntryDate IS NOT NULL
               THEN 'Last interval entry: ' + CONVERT(VARCHAR(10), LastIntervalEntryDate, 120) + '.'
               ELSE CAST(@MeasDays AS NVARCHAR(10)) + ' days elapsed since pan setup.'
          END, 500
      ),
      'ALERT',
      'PanIntervalReminder',
      SaltpanId
    FROM PanSupervisors;
  `, [{ name: 'MeasDays', type: require('mssql').Int, value: measDays }]);

  // Dynamic Water Level Measurement Period alert for all 3 roles (SUPERVISOR, MANAGER, MD)
  const wlSettingRes = await executeQuery(`
    SELECT TOP 1 SettingValue, UpdatedAt FROM dbo.ReportSettings WHERE SettingKey = 'WATER_LEVEL_PERIOD_DAYS'
  `);
  const wlDays = Math.max(1, parseInt(wlSettingRes.recordset[0]?.SettingValue || '1', 10) || 1);
  const wlSettingDate = wlSettingRes.recordset[0]?.UpdatedAt || new Date();
  if (wlDays > 1) {
    await executeQuery(`
      ;WITH DueWaterPans AS (
        SELECT s.SaltpanId, s.PanNumber, s.PanName, s.Location, s.CreatedAt,
               (SELECT MAX(p.EntryDate) FROM dbo.PanDailyEntries p WHERE p.SaltpanId = s.SaltpanId AND (p.WaterDepth IS NOT NULL OR p.WaterLevelCm IS NOT NULL)) AS LastWaterDate
        FROM dbo.Saltpans s
        WHERE s.IsActive = 1 AND s.PlotId IS NOT NULL AND s.PanCategory IN ('PATTHY', 'THEPPAM')
          AND NOT EXISTS (
            SELECT 1 FROM dbo.Notifications n
            WHERE n.RelatedModule = 'WaterLevelPeriodAlert'
              AND n.RelatedRecordId = s.SaltpanId
              AND n.CreatedAt >= DATEADD(DAY, -@WlDays, SYSUTCDATETIME())
          )
      ),
      OverdueWaterPans AS (
        SELECT * FROM DueWaterPans
        WHERE CASE
                WHEN LastWaterDate IS NOT NULL THEN DATEDIFF(DAY, LastWaterDate, CAST(GETDATE() AS DATE))
                ELSE DATEDIFF(DAY, CAST(@SettingDate AS DATE), CAST(GETDATE() AS DATE))
              END >= @WlDays
      ),
      TargetRoles AS (
        SELECT 'SUPERVISOR' AS RoleName UNION ALL SELECT 'MANAGER' UNION ALL SELECT 'MD'
      )
      INSERT INTO dbo.Notifications (UserId, RoleTarget, Title, Message, NotificationType, RelatedModule, RelatedRecordId)
      SELECT NULL, tr.RoleName,
             LEFT('Water Level Period Alert (' + CAST(@WlDays AS NVARCHAR(10)) + 'd) — ' + owp.PanNumber, 150),
             LEFT('Water Level measurement is due every ' + CAST(@WlDays AS NVARCHAR(10)) + ' day(s) for ' + ISNULL(owp.Location + ' ', '') + owp.PanNumber + ' (' + owp.PanName + ').', 500),
             'ALERT', 'WaterLevelPeriodAlert', owp.SaltpanId
      FROM OverdueWaterPans owp
      CROSS JOIN TargetRoles tr;
    `, [
      { name: 'WlDays', type: require('mssql').Int, value: wlDays },
      { name: 'SettingDate', type: require('mssql').DateTime2, value: new Date(wlSettingDate) },
    ]);
  }

  // Harvest date reminders from Opening Stock & Product Weighments
  await executeQuery(`
    ;WITH DueStockHarvest AS (
      SELECT sr.StockId, p.ProductName, sr.NextHarvestDate
      FROM dbo.StockRegister sr
      INNER JOIN dbo.Products p ON p.ProductId = sr.ProductId
      WHERE sr.SaltpanId IS NULL AND p.IsActive = 1
        AND sr.NextHarvestDate IS NOT NULL
        AND sr.NextHarvestDate <= CAST(GETDATE() AS DATE)
        AND NOT EXISTS (
          SELECT 1 FROM dbo.Notifications n
          WHERE n.RelatedModule = 'StockHarvestReminder'
            AND n.RelatedRecordId = sr.StockId
            AND CAST(n.CreatedAt AS DATE) = CAST(GETDATE() AS DATE)
        )
    ),
    TargetRoles AS (
      SELECT 'SUPERVISOR' AS RoleName UNION ALL SELECT 'MANAGER' UNION ALL SELECT 'MD'
    )
    INSERT INTO dbo.Notifications (UserId, RoleTarget, Title, Message, NotificationType, RelatedModule, RelatedRecordId)
    SELECT NULL, tr.RoleName,
           LEFT('Harvest Date Reminder — ' + dsh.ProductName, 150),
           LEFT('Target harvesting date (' + CONVERT(VARCHAR(10), dsh.NextHarvestDate, 120) + ') reached for ' + dsh.ProductName + '.', 500),
           'ALERT', 'StockHarvestReminder', dsh.StockId
    FROM DueStockHarvest dsh
    CROSS JOIN TargetRoles tr;
  `);

  // Harvest date reminders from Product Weighments for all pans (SUPERVISOR, MANAGER, MD)
  await executeQuery(`
    ;WITH DueWeighHarvest AS (
      SELECT pw.SaltpanId, pw.PanNumber, pw.ProductName, MAX(pw.NextHarvestDate) AS NextHarvestDate
      FROM dbo.ProductWeighments pw
      WHERE pw.IsCancelled = 0
        AND pw.SaltpanId IS NOT NULL
        AND pw.NextHarvestDate IS NOT NULL
        AND pw.NextHarvestDate <= CAST(GETDATE() AS DATE)
        AND NOT EXISTS (
          SELECT 1 FROM dbo.Notifications n
          WHERE n.RelatedModule = 'WeighmentHarvestReminder'
            AND n.RelatedRecordId = pw.SaltpanId
            AND CAST(n.CreatedAt AS DATE) = CAST(GETDATE() AS DATE)
        )
      GROUP BY pw.SaltpanId, pw.PanNumber, pw.ProductName
    ),
    TargetRoles AS (
      SELECT 'SUPERVISOR' AS RoleName UNION ALL SELECT 'MANAGER' UNION ALL SELECT 'MD'
    )
    INSERT INTO dbo.Notifications (UserId, RoleTarget, Title, Message, NotificationType, RelatedModule, RelatedRecordId)
    SELECT NULL, tr.RoleName,
           LEFT('Weighment Harvest Reminder — ' + dwh.PanNumber, 150),
           LEFT('Harvesting date (' + CONVERT(VARCHAR(10), dwh.NextHarvestDate, 120) + ') reached for ' + dwh.ProductName + ' on Pan ' + dwh.PanNumber + '.', 500),
           'ALERT', 'WeighmentHarvestReminder', dwh.SaltpanId
    FROM DueWeighHarvest dwh
    CROSS JOIN TargetRoles tr;
  `);
}

module.exports = { syncSevenDayIntervalReminders };
