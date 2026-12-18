const { executeQuery, sql } = require('../config/db');
const { parsePagination, paginatedResponse } = require('../utils/queryPagination');

async function listAuditLogs(req, res, next) {
  try {
    const { page, limit, offset } = parsePagination(req.query);
    const conds = ['1=1'];
    const params = [
      { name: 'Offset', type: sql.Int, value: offset },
      { name: 'Limit', type: sql.Int, value: limit },
    ];

    if (req.query.module) {
      conds.push('Module = @Module');
      params.push({ name: 'Module', type: sql.NVarChar(60), value: req.query.module });
    }
    if (req.query.action) {
      conds.push('Action = @Action');
      params.push({ name: 'Action', type: sql.NVarChar(40), value: req.query.action });
    }
    if (req.query.username) {
      conds.push('Username LIKE @Username');
      params.push({ name: 'Username', type: sql.NVarChar(60), value: `%${req.query.username.trim()}%` });
    }
    if (req.query.startDate) {
      conds.push('CAST(CreatedAt AS DATE) >= @StartDate');
      params.push({ name: 'StartDate', type: sql.Date, value: req.query.startDate });
    }
    if (req.query.endDate) {
      conds.push('CAST(CreatedAt AS DATE) <= @EndDate');
      params.push({ name: 'EndDate', type: sql.Date, value: req.query.endDate });
    }

    const whereSql = conds.join(' AND ');
    const countRes = await executeQuery(`SELECT COUNT(*) AS Total FROM dbo.AuditLogs WHERE ${whereSql}`, params);
    const rowsRes = await executeQuery(
      `SELECT AuditId, UserId, Username, Action, Module, RecordId, PreviousValue, NewValue, ChangeReason, IpAddress, CreatedAt
       FROM dbo.AuditLogs
       WHERE ${whereSql}
       ORDER BY CreatedAt DESC, AuditId DESC
       OFFSET @Offset ROWS FETCH NEXT @Limit ROWS ONLY`,
      params
    );

    res.json(paginatedResponse(rowsRes.recordset, countRes.recordset[0].Total, page, limit));
  } catch (err) {
    next(err);
  }
}

async function listNotifications(req, res, next) {
  try {
    const { page, limit, offset } = parsePagination(req.query);
    const unreadOnly = req.query.unreadOnly === 'true';
    const conds = ['(UserId = @UserId OR (UserId IS NULL AND RoleTarget = @RoleName))'];
    if (unreadOnly) conds.push('IsRead = 0');

    const params = [
      { name: 'UserId', type: sql.Int, value: req.user.userId },
      { name: 'RoleName', type: sql.NVarChar(30), value: req.user.role },
      { name: 'Offset', type: sql.Int, value: offset },
      { name: 'Limit', type: sql.Int, value: limit },
    ];

    const whereSql = conds.join(' AND ');
    const countRes = await executeQuery(`SELECT COUNT(*) AS Total FROM dbo.Notifications WHERE ${whereSql}`, params);
    const unreadRes = await executeQuery(
      `SELECT COUNT(*) AS UnreadCount FROM dbo.Notifications WHERE (UserId = @UserId OR (UserId IS NULL AND RoleTarget = @RoleName)) AND IsRead = 0`,
      params
    );
    const rowsRes = await executeQuery(
      `SELECT * FROM dbo.Notifications
       WHERE ${whereSql}
       ORDER BY CreatedAt DESC
       OFFSET @Offset ROWS FETCH NEXT @Limit ROWS ONLY`,
      params
    );

    res.json({
      ...paginatedResponse(rowsRes.recordset, countRes.recordset[0].Total, page, limit),
      unreadCount: unreadRes.recordset[0].UnreadCount,
    });
  } catch (err) {
    next(err);
  }
}

async function markNotificationRead(req, res, next) {
  try {
    const id = parseInt(req.params.id, 10);
    await executeQuery(
      `UPDATE dbo.Notifications
       SET IsRead = 1, ReadAt = SYSUTCDATETIME()
       WHERE NotificationId = @Id AND (UserId = @UserId OR RoleTarget = @RoleName)`,
      [
        { name: 'Id', type: sql.BigInt, value: id },
        { name: 'UserId', type: sql.Int, value: req.user.userId },
        { name: 'RoleName', type: sql.NVarChar(30), value: req.user.role },
      ]
    );
    res.json({ success: true, message: 'Notification marked as read' });
  } catch (err) {
    next(err);
  }
}

async function markAllNotificationsRead(req, res, next) {
  try {
    await executeQuery(
      `UPDATE dbo.Notifications
       SET IsRead = 1, ReadAt = SYSUTCDATETIME()
       WHERE IsRead = 0 AND (UserId = @UserId OR (UserId IS NULL AND RoleTarget = @RoleName))`,
      [
        { name: 'UserId', type: sql.Int, value: req.user.userId },
        { name: 'RoleName', type: sql.NVarChar(30), value: req.user.role },
      ]
    );
    res.json({ success: true, message: 'All notifications marked as read' });
  } catch (err) {
    next(err);
  }
}

async function deleteNotification(req, res, next) {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ success: false, message: 'Invalid notification ID' });
    }
    await executeQuery(
      `DELETE FROM dbo.Notifications
       WHERE NotificationId = @Id AND (UserId = @UserId OR RoleTarget = @RoleName)`,
      [
        { name: 'Id', type: sql.BigInt, value: id },
        { name: 'UserId', type: sql.Int, value: req.user.userId },
        { name: 'RoleName', type: sql.NVarChar(30), value: req.user.role },
      ]
    );
    res.json({ success: true, message: 'Notification deleted' });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  listAuditLogs,
  listNotifications,
  markNotificationRead,
  deleteNotification,
  markAllNotificationsRead,
};
