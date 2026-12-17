const { sql, getPool } = require('../config/db');
const { createNotification } = require('../utils/notificationHelper');

/**
 * Raise a deduplicated operational alert and dispatch in-app notifications
 * to both MD and MANAGER immediately after persistence.
 */
async function triggerAlert({
  transaction = null,
  alertKey,
  alertType,
  severity = 'MEDIUM',
  siteId = null,
  areaId = null,
  panId = null,
  title,
  message,
  sourceModule = null,
  sourceRecordId = null,
  roleTargets = ['MD', 'MANAGER'],
  userTargets = [],
}) {
  const pool = await getPool();
  const req = transaction ? new sql.Request(transaction) : pool.request();

  // Deduplicate active (unacknowledged) alerts with same AlertKey
  const existing = await req
    .input('AlertKey', sql.NVarChar(120), alertKey)
    .query(`SELECT AlertId FROM dbo.AlertEvents WHERE AlertKey = @AlertKey AND DeliveryStatus <> 'ACKNOWLEDGED'`);

  if (existing.recordset[0]) {
    return { deduplicated: true, alertId: existing.recordset[0].AlertId };
  }

  const insReq = transaction ? new sql.Request(transaction) : pool.request();
  const insRes = await insReq
    .input('AlertKey', sql.NVarChar(120), alertKey)
    .input('AlertType', sql.NVarChar(40), alertType)
    .input('Severity', sql.NVarChar(20), severity)
    .input('SiteId', sql.Int, siteId)
    .input('AreaId', sql.Int, areaId)
    .input('PanId', sql.Int, panId)
    .input('Title', sql.NVarChar(200), title)
    .input('Message', sql.NVarChar(600), message)
    .input('SourceModule', sql.NVarChar(50), sourceModule)
    .input('SourceRecordId', sql.BigInt, sourceRecordId)
    .input('RecipientUserIds', sql.NVarChar(500), userTargets.length ? userTargets.join(',') : null)
    .query(`
      INSERT INTO dbo.AlertEvents
        (AlertKey, AlertType, Severity, SiteId, AreaId, PanId, Title, Message, SourceModule, SourceRecordId, RecipientUserIds, DeliveryStatus)
      OUTPUT INSERTED.AlertId
      VALUES
        (@AlertKey, @AlertType, @Severity, @SiteId, @AreaId, @PanId, @Title, @Message, @SourceModule, @SourceRecordId, @RecipientUserIds, 'PENDING')
    `);

  const alertId = insRes.recordset[0].AlertId;

  try {
    for (const roleTarget of roleTargets) {
      await createNotification({
        transaction,
        roleTarget,
        title,
        message,
        notificationType: alertType,
        relatedModule: sourceModule,
        relatedRecordId: sourceRecordId ? Number(sourceRecordId) : null,
      });
    }
    for (const userId of userTargets) {
      await createNotification({
        transaction,
        userId,
        title,
        message,
        notificationType: alertType,
        relatedModule: sourceModule,
        relatedRecordId: sourceRecordId ? Number(sourceRecordId) : null,
      });
    }

    const updReq = transaction ? new sql.Request(transaction) : pool.request();
    await updReq
      .input('AlertId', sql.BigInt, alertId)
      .query(`UPDATE dbo.AlertEvents SET DeliveryStatus = 'SENT', UpdatedAt = SYSUTCDATETIME() WHERE AlertId = @AlertId`);
  } catch (err) {
    const failReq = transaction ? new sql.Request(transaction) : pool.request();
    await failReq
      .input('AlertId', sql.BigInt, alertId)
      .input('LastError', sql.NVarChar(300), String(err.message).slice(0, 300))
      .query(`
        UPDATE dbo.AlertEvents
        SET DeliveryStatus = 'RETRY', RetryCount = RetryCount + 1, LastError = @LastError, UpdatedAt = SYSUTCDATETIME()
        WHERE AlertId = @AlertId
      `);
  }

  return { deduplicated: false, alertId };
}

/**
 * Retry any alerts stuck in PENDING or RETRY state (called by background scheduler).
 */
async function retryPendingAlerts() {
  const pool = await getPool();
  const res = await pool.request().query(`
    SELECT TOP 25 * FROM dbo.AlertEvents
    WHERE DeliveryStatus IN ('PENDING', 'RETRY') AND RetryCount < 5
    ORDER BY CreatedAt ASC
  `);

  for (const alert of res.recordset) {
    try {
      const roleTargets = alert.AlertType === 'INVALID_PLOT_DATA'
        ? ['MD', 'MANAGER']
        : ['MD', 'MANAGER'];
      for (const roleTarget of roleTargets) {
        await createNotification({
          roleTarget,
          title: alert.Title,
          message: alert.Message,
          notificationType: alert.AlertType,
          relatedModule: alert.SourceModule,
          relatedRecordId: alert.SourceRecordId ? Number(alert.SourceRecordId) : null,
        });
      }
      const userTargets = String(alert.RecipientUserIds || '')
        .split(',')
        .map((id) => parseInt(id, 10))
        .filter((id) => Number.isInteger(id) && id > 0);
      for (const userId of userTargets) {
        await createNotification({
          userId,
          title: alert.Title,
          message: alert.Message,
          notificationType: alert.AlertType,
          relatedModule: alert.SourceModule,
          relatedRecordId: alert.SourceRecordId ? Number(alert.SourceRecordId) : null,
        });
      }
      await pool.request()
        .input('AlertId', sql.BigInt, alert.AlertId)
        .query(`UPDATE dbo.AlertEvents SET DeliveryStatus = 'SENT', UpdatedAt = SYSUTCDATETIME() WHERE AlertId = @AlertId`);
    } catch (err) {
      await pool.request()
        .input('AlertId', sql.BigInt, alert.AlertId)
        .input('Err', sql.NVarChar(300), String(err.message).slice(0, 300))
        .query(`
          UPDATE dbo.AlertEvents
          SET DeliveryStatus = CASE WHEN RetryCount + 1 >= 5 THEN 'FAILED' ELSE 'RETRY' END,
              RetryCount = RetryCount + 1,
              LastError = @Err,
              UpdatedAt = SYSUTCDATETIME()
          WHERE AlertId = @AlertId
        `);
    }
  }
}

/**
 * Fetch configurable operational threshold settings from dbo.ReportSettings.
 */
async function getOperationalRules(transaction = null) {
  const pool = await getPool();
  const req = transaction ? new sql.Request(transaction) : pool.request();
  const res = await req.query(`
    SELECT SettingKey, SettingValue FROM dbo.ReportSettings
    WHERE SettingGroup IN ('RESERVOIR', 'CRYSTALLIZER', 'LIFECYCLE', 'RAKING', 'ENVIRONMENT', 'ALERTS')
  `);
  const map = Object.fromEntries(res.recordset.map((r) => [r.SettingKey, r.SettingValue]));
  return {
    densityMinBe: Number(map.DENSITY_MIN_BE ?? 3.0),
    densityMaxBe: Number(map.DENSITY_MAX_BE ?? 29.0),
    reservoirDensityMin: Number(map.RESERVOIR_DENSITY_MIN_BE ?? 10.0),
    reservoirDensityMax: Number(map.RESERVOIR_DENSITY_MAX_BE ?? 16.0),
    reservoirWaterMin: Number(map.RESERVOIR_WATER_LEVEL_MIN_CM ?? 30.0),
    reservoirWaterMax: Number(map.RESERVOIR_WATER_LEVEL_MAX_CM ?? 200.0),
    crystallizerDensityMin: Number(map.CRYSTALLIZER_DENSITY_MIN_BE ?? 26.0),
    crystallizerDensityMax: Number(map.CRYSTALLIZER_DENSITY_MAX_BE ?? 29.5),
    crystallizerWaterMin: Number(map.CRYSTALLIZER_WATER_LEVEL_MIN_CM ?? 5.0),
    crystallizerWaterMax: Number(map.CRYSTALLIZER_WATER_LEVEL_MAX_CM ?? 35.0),
    crystallizerBedTarget: Number(map.CRYSTALLIZER_BED_THICKNESS_TARGET_CM ?? 4.5),
    harvestCycleMinDays: Number(map.HARVEST_CYCLE_MIN_DAYS ?? 7),
    harvestCycleMaxDays: Number(map.HARVEST_CYCLE_MAX_DAYS ?? 14),
    rakingDirection: map.RAKING_OPERATING_DIRECTION || 'BOTH',
    rakingTargetPct: Number(map.RAKING_TARGET_COMPLETION_PCT ?? 90.0),
    tempMaxC: Number(map.TEMPERATURE_MAX_C ?? 45.0),
  };
}

module.exports = { triggerAlert, retryPendingAlerts, getOperationalRules };
