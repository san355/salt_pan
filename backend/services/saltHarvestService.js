const { getPool, sql } = require('../config/db');
const { createNotification } = require('../utils/notificationHelper');

let schemaEnsured = false;

function toIsoDate(value) {
  if (!value) return null;
  if (typeof value === 'string') return value.slice(0, 10);
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    const y = value.getFullYear();
    const m = String(value.getMonth() + 1).padStart(2, '0');
    const d = String(value.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return String(value).slice(0, 10);
}

function addDaysIso(isoDate, days) {
  const base = toIsoDate(isoDate);
  if (!base) return null;
  const [y, m, d] = base.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + Number(days || 0));
  return dt.toISOString().slice(0, 10);
}

function diffDays(fromIso, toIso) {
  const a = toIsoDate(fromIso);
  const b = toIsoDate(toIso);
  if (!a || !b) return null;
  const [y1, m1, d1] = a.split('-').map(Number);
  const [y2, m2, d2] = b.split('-').map(Number);
  const ms = Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1);
  return Math.round(ms / 86400000);
}

function getLocalTodayIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * Idempotently ensures required tracking columns exist on dbo.Saltpans
 * and dbo.SaltHarvestCycles history table exists. Reuses existing Saltpans,
 * SaltProduction, StockRegister and ReportSettings tables.
 */
async function ensureSaltHarvestSchema() {
  if (schemaEnsured) return;
  const pool = await getPool();

  await pool.request().query(`
    IF COL_LENGTH('dbo.Saltpans', 'LastSaltHarvestDate') IS NULL
      ALTER TABLE dbo.Saltpans ADD LastSaltHarvestDate DATE NULL;
    IF COL_LENGTH('dbo.Saltpans', 'NextSaltHarvestDueDate') IS NULL
      ALTER TABLE dbo.Saltpans ADD NextSaltHarvestDueDate DATE NULL;
    IF COL_LENGTH('dbo.Saltpans', 'SaltHarvestStatus') IS NULL
      ALTER TABLE dbo.Saltpans ADD SaltHarvestStatus NVARCHAR(30) NULL;
  `);

  await pool.request().query(`
    IF OBJECT_ID('dbo.SaltHarvestCycles', 'U') IS NULL
    BEGIN
      CREATE TABLE dbo.SaltHarvestCycles (
        HarvestCycleId       INT IDENTITY(1,1) PRIMARY KEY,
        SaltpanId            INT NOT NULL,
        CycleNumber          INT NOT NULL DEFAULT 1,
        CycleStartDate       DATE NULL,
        DueDate              DATE NULL,
        ActualHarvestDate    DATE NOT NULL,
        HarvestedQuantityMT  DECIMAL(14,3) NOT NULL,
        IntervalDays         INT NOT NULL DEFAULT 15,
        SaltProductionId     INT NULL,
        SupervisorId         INT NOT NULL,
        Remarks              NVARCHAR(500) NULL,
        Status               NVARCHAR(30) NOT NULL DEFAULT 'COMPLETED',
        CreatedAt            DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME()
      );
      CREATE INDEX IX_SaltHarvestCycles_SaltpanId ON dbo.SaltHarvestCycles (SaltpanId, ActualHarvestDate DESC);
    END
    IF COL_LENGTH('dbo.SaltHarvestCycles', 'HeapPhotoUrl') IS NULL
      ALTER TABLE dbo.SaltHarvestCycles ADD HeapPhotoUrl NVARCHAR(500) NULL;
    IF COL_LENGTH('dbo.SaltHarvestCycles', 'Latitude') IS NULL
      ALTER TABLE dbo.SaltHarvestCycles ADD Latitude FLOAT NULL;
    IF COL_LENGTH('dbo.SaltHarvestCycles', 'Longitude') IS NULL
      ALTER TABLE dbo.SaltHarvestCycles ADD Longitude FLOAT NULL;
    IF COL_LENGTH('dbo.SaltHarvestCycles', 'GpsAccuracyM') IS NULL
      ALTER TABLE dbo.SaltHarvestCycles ADD GpsAccuracyM FLOAT NULL;
  `);

  await pool.request().query(`
    IF NOT EXISTS (SELECT 1 FROM dbo.ReportSettings WHERE SettingKey = 'SALT_HARVESTING_PERIOD_DAYS')
    INSERT INTO dbo.ReportSettings (SettingKey, SettingValue, Description)
    VALUES ('SALT_HARVESTING_PERIOD_DAYS', '15', 'Default automatic salt harvesting cycle interval (days)');
  `);

  schemaEnsured = true;
}

async function getHarvestCycleSettings(transaction = null) {
  const pool = await getPool();
  const req = transaction ? new sql.Request(transaction) : pool.request();
  const res = await req.query(`
    SELECT SettingKey, SettingValue
    FROM dbo.ReportSettings
    WHERE SettingKey IN ('SALT_HARVESTING_PERIOD_DAYS', 'GYPSUM_TAKEN_PERIOD_DAYS')
  `);
  let saltDays = 15;
  let gypsumDays = 700;
  for (const row of res.recordset) {
    const val = parseInt(row.SettingValue, 10);
    if (!Number.isFinite(val) || val <= 0) continue;
    if (row.SettingKey === 'SALT_HARVESTING_PERIOD_DAYS') saltDays = val;
    if (row.SettingKey === 'GYPSUM_TAKEN_PERIOD_DAYS') gypsumDays = val;
  }
  return { saltDays, gypsumDays };
}

async function getHarvestCycleDays(transaction = null) {
  const { saltDays } = await getHarvestCycleSettings(transaction);
  return saltDays;
}

function getCycleDaysForCategory(category, cycleSettings) {
  const cat = String(category || 'PATTHY').toUpperCase();
  if (typeof cycleSettings === 'number') return cycleSettings;
  if (cat === 'THEPPAM') return cycleSettings?.gypsumDays || 700;
  return cycleSettings?.saltDays || 15;
}

/**
 * Compute authoritative live harvesting status for a single pan.
 */
function computePanHarvestStatus(pan, todayIso = getLocalTodayIso(), cycleSettings = 15) {
  const cycleDays = getCycleDaysForCategory(pan.PanCategory, cycleSettings);
  const isActive = Boolean(pan.IsActive) && String(pan.Status || '').toUpperCase() !== 'INACTIVE';
  if (!isActive) {
    return {
      status: 'INACTIVE',
      lastHarvestDate: toIsoDate(pan.LastSaltHarvestDate),
      nextDueDate: toIsoDate(pan.NextSaltHarvestDueDate),
      daysRemaining: null,
      cycleDays,
    };
  }

  const lastDate = toIsoDate(pan.LastSaltHarvestDate);
  let nextDue = lastDate ? addDaysIso(lastDate, cycleDays) : toIsoDate(pan.NextSaltHarvestDueDate);

  if (!nextDue && pan.ExpectedHarvestDate) {
    nextDue = toIsoDate(pan.ExpectedHarvestDate);
  } else if (!nextDue && pan.WaterSuppliedDate) {
    nextDue = addDaysIso(pan.WaterSuppliedDate, cycleDays);
  } else if (!nextDue && pan.OpeningDate) {
    nextDue = addDaysIso(pan.OpeningDate, cycleDays);
  }

  // If harvested today, show COMPLETED until tomorrow when the next cycle counts down
  if (lastDate === todayIso) {
    return {
      status: 'COMPLETED',
      lastHarvestDate: lastDate,
      nextDueDate: nextDue || addDaysIso(todayIso, cycleDays),
      daysRemaining: nextDue ? diffDays(todayIso, nextDue) : cycleDays,
      cycleDays,
    };
  }

  if (!nextDue) {
    return {
      status: 'UPCOMING',
      lastHarvestDate: lastDate,
      nextDueDate: null,
      daysRemaining: null,
      cycleDays,
    };
  }

  const remaining = diffDays(todayIso, nextDue);
  let status = 'UPCOMING';
  if (remaining < 0) status = 'OVERDUE';
  else if (remaining === 0) status = 'DUE_TODAY';
  else status = 'UPCOMING';

  return {
    status,
    lastHarvestDate: lastDate,
    nextDueDate: nextDue,
    daysRemaining: remaining,
    cycleDays,
  };
}

/**
 * Automatic background alert generator for Due Today and Overdue salt harvesting pans.
 * Sends deduplicated notifications once per pan/date/role to MD, MANAGER and assigned SUPERVISORs.
 */
async function syncSaltHarvestAlerts() {
  try {
    await ensureSaltHarvestSchema();
    const pool = await getPool();
    const todayIso = getLocalTodayIso();
    const cycleSettings = await getHarvestCycleSettings();

    const pansRes = await pool.request().query(`
      SELECT s.SaltpanId, s.PanNumber, s.PanName, s.PanCategory, s.Location, s.IsActive, s.Status,
             s.LastSaltHarvestDate, s.NextSaltHarvestDueDate, s.ExpectedHarvestDate, s.WaterSuppliedDate, s.OpeningDate,
             lp.PlotName
      FROM dbo.Saltpans s
      LEFT JOIN dbo.LocationPlots lp ON lp.PlotId = s.PlotId
      WHERE s.IsActive = 1
        AND ISNULL(s.Status, 'ACTIVE') <> 'INACTIVE'
        AND s.PanCategory IN ('PATTHY', 'THEPPAM')
        AND (
          s.NextSaltHarvestDueDate IS NOT NULL AND s.NextSaltHarvestDueDate <= @Today
          OR (s.NextSaltHarvestDueDate IS NULL AND s.ExpectedHarvestDate IS NOT NULL AND s.ExpectedHarvestDate <= @Today)
        )
    `.replace(/@Today/g, `'${todayIso}'`));

    // Cap notification burst per run while still alerting all overdue/due items over time
    const candidates = pansRes.recordset.slice(0, 60);
    for (const pan of candidates) {
      const calc = computePanHarvestStatus(pan, todayIso, cycleSettings);
      if (calc.status !== 'DUE_TODAY' && calc.status !== 'OVERDUE') continue;

      const isOverdue = calc.status === 'OVERDUE';
      const notifType = isOverdue ? 'SALT_HARVEST_OVERDUE' : 'SALT_HARVEST_DUE';
      const title = isOverdue
        ? `Overdue Harvesting: ${pan.PanNumber}`
        : `Harvesting Due Today: ${pan.PanNumber}`;
      const locLabel = [pan.Location, pan.PlotName, pan.PanName || pan.PanNumber].filter(Boolean).join(' / ');
      const message = isOverdue
        ? `${locLabel} (${pan.PanCategory}) is ${Math.abs(calc.daysRemaining)} day(s) overdue for harvesting (Due: ${calc.nextDueDate}).`
        : `${locLabel} (${pan.PanCategory}) is due for ${calc.cycleDays}-day harvesting today (${calc.nextDueDate}).`;

      // Deduplicate once per pan, type, and calendar day across system
      const dupCheck = await pool.request()
        .input('SaltpanId', sql.Int, pan.SaltpanId)
        .input('NotifType', sql.NVarChar(40), notifType)
        .input('Today', sql.Date, todayIso)
        .query(`
          SELECT TOP 1 NotificationId
          FROM dbo.Notifications
          WHERE RelatedModule = 'SaltHarvestCycles'
            AND RelatedRecordId = @SaltpanId
            AND NotificationType = @NotifType
            AND CAST(CreatedAt AS DATE) = @Today
        `);
      if (dupCheck.recordset[0]) continue;

      // Notify MD and MANAGER
      await createNotification({
        roleTarget: 'MD',
        title,
        message,
        notificationType: notifType,
        relatedModule: 'SaltHarvestCycles',
        relatedRecordId: pan.SaltpanId,
      });
      await createNotification({
        roleTarget: 'MANAGER',
        title,
        message,
        notificationType: notifType,
        relatedModule: 'SaltHarvestCycles',
        relatedRecordId: pan.SaltpanId,
      });

      // Notify assigned supervisors (or all active supervisors if unassigned)
      const supRes = await pool.request()
        .input('SaltpanId', sql.Int, pan.SaltpanId)
        .query(`
          SELECT DISTINCT u.UserId
          FROM dbo.UserSaltpanAssignments usa
          INNER JOIN dbo.Users u ON u.UserId = usa.UserId
          INNER JOIN dbo.Roles r ON r.RoleId = u.RoleId
          WHERE usa.SaltpanId = @SaltpanId AND usa.IsActive = 1
            AND u.IsActive = 1 AND r.RoleName = 'SUPERVISOR'
        `);
      if (supRes.recordset.length > 0) {
        for (const sup of supRes.recordset) {
          await createNotification({
            userId: sup.UserId,
            title,
            message,
            notificationType: notifType,
            relatedModule: 'SaltHarvestCycles',
            relatedRecordId: pan.SaltpanId,
          });
        }
      } else {
        await createNotification({
          roleTarget: 'SUPERVISOR',
          title,
          message,
          notificationType: notifType,
          relatedModule: 'SaltHarvestCycles',
          relatedRecordId: pan.SaltpanId,
        });
      }
    }
  } catch (err) {
    console.error('[SaltHarvestAlerts] Warning:', err.message);
  }
}

module.exports = {
  ensureSaltHarvestSchema,
  getHarvestCycleSettings,
  getHarvestCycleDays,
  getCycleDaysForCategory,
  computePanHarvestStatus,
  syncSaltHarvestAlerts,
  toIsoDate,
  addDaysIso,
  diffDays,
  getLocalTodayIso,
};
