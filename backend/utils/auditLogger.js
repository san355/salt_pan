const { sql, getPool } = require('../config/db');

/**
 * Record an immutable audit log entry in dbo.AuditLogs.
 * Accepts either a SQL Transaction or uses the global pool.
 */
async function logAudit({
  transaction = null,
  userId = null,
  username = 'SYSTEM',
  action,
  module,
  recordId = null,
  previousValue = null,
  newValue = null,
  changeReason = null,
  ipAddress = null,
}) {
  const executor = transaction ? new sql.Request(transaction) : (await getPool()).request();
  const prevStr = previousValue !== null && previousValue !== undefined
    ? (typeof previousValue === 'string' ? previousValue : JSON.stringify(previousValue))
    : null;
  const newStr = newValue !== null && newValue !== undefined
    ? (typeof newValue === 'string' ? newValue : JSON.stringify(newValue))
    : null;

  await executor
    .input('UserId', sql.Int, userId)
    .input('Username', sql.NVarChar(60), username)
    .input('Action', sql.NVarChar(40), action)
    .input('Module', sql.NVarChar(60), module)
    .input('RecordId', sql.NVarChar(60), recordId !== null ? String(recordId) : null)
    .input('PreviousValue', sql.NVarChar(sql.MAX), prevStr)
    .input('NewValue', sql.NVarChar(sql.MAX), newStr)
    .input('ChangeReason', sql.NVarChar(500), changeReason)
    .input('IpAddress', sql.NVarChar(64), ipAddress)
    .query(`
      INSERT INTO dbo.AuditLogs
        (UserId, Username, Action, Module, RecordId, PreviousValue, NewValue, ChangeReason, IpAddress)
      VALUES
        (@UserId, @Username, @Action, @Module, @RecordId, @PreviousValue, @NewValue, @ChangeReason, @IpAddress)
    `);
}

module.exports = { logAudit };
