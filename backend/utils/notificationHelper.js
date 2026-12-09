const { sql, getPool } = require('../config/db');

/**
 * Create a persistent notification for a specific user or all active users of a target role.
 */
async function createNotification({
  transaction = null,
  userId = null,
  roleTarget = null,
  title,
  message,
  notificationType,
  relatedModule = null,
  relatedRecordId = null,
}) {
  const exec = async (req) => {
    await req
      .input('UserId', sql.Int, userId)
      .input('RoleTarget', sql.NVarChar(30), roleTarget)
      .input('Title', sql.NVarChar(150), title)
      .input('Message', sql.NVarChar(500), message)
      .input('NotificationType', sql.NVarChar(30), notificationType)
      .input('RelatedModule', sql.NVarChar(50), relatedModule)
      .input('RelatedRecordId', sql.Int, relatedRecordId)
      .query(`
        INSERT INTO dbo.Notifications
          (UserId, RoleTarget, Title, Message, NotificationType, RelatedModule, RelatedRecordId)
        VALUES
          (@UserId, @RoleTarget, @Title, @Message, @NotificationType, @RelatedModule, @RelatedRecordId)
      `);
  };

  if (userId) {
    const req = transaction ? new sql.Request(transaction) : (await getPool()).request();
    return exec(req);
  }

  if (roleTarget) {
    const pool = await getPool();
    const usersReq = transaction ? new sql.Request(transaction) : pool.request();
    const res = await usersReq
      .input('RoleName', sql.NVarChar(30), roleTarget)
      .query(`
        SELECT u.UserId
        FROM dbo.Users u
        INNER JOIN dbo.Roles r ON r.RoleId = u.RoleId
        WHERE r.RoleName = @RoleName AND u.IsActive = 1
      `);
    for (const row of res.recordset) {
      const req = transaction ? new sql.Request(transaction) : pool.request();
      await req
        .input('UserId', sql.Int, row.UserId)
        .input('RoleTarget', sql.NVarChar(30), roleTarget)
        .input('Title', sql.NVarChar(150), title)
        .input('Message', sql.NVarChar(500), message)
        .input('NotificationType', sql.NVarChar(30), notificationType)
        .input('RelatedModule', sql.NVarChar(50), relatedModule)
        .input('RelatedRecordId', sql.Int, relatedRecordId)
        .query(`
          INSERT INTO dbo.Notifications
            (UserId, RoleTarget, Title, Message, NotificationType, RelatedModule, RelatedRecordId)
          VALUES
            (@UserId, @RoleTarget, @Title, @Message, @NotificationType, @RelatedModule, @RelatedRecordId)
        `);
    }
  }
}

module.exports = { createNotification };
