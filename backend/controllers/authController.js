const authService = require('../services/authService');
const { executeQuery, sql } = require('../config/db');
const { parsePagination, paginatedResponse } = require('../utils/queryPagination');

async function login(req, res, next) {
  try {
    const ipAddress = (req.headers['x-forwarded-for'] || req.ip || '').toString().split(',')[0].trim();
    const userAgent = req.headers['user-agent'] || '';
    const data = await authService.login({
      username: req.body.username,
      password: req.body.password,
      ipAddress,
      userAgent,
    });
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

async function refresh(req, res, next) {
  try {
    const ipAddress = (req.headers['x-forwarded-for'] || req.ip || '').toString().split(',')[0].trim();
    const userAgent = req.headers['user-agent'] || '';
    const data = await authService.refresh({
      refreshToken: req.body.refreshToken,
      ipAddress,
      userAgent,
    });
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

async function logout(req, res, next) {
  try {
    await authService.logout({
      userId: req.user?.userId || null,
      username: req.user?.username || null,
      refreshToken: req.body?.refreshToken || null,
      ipAddress: req.clientIp || req.ip,
      userAgent: req.headers['user-agent'] || '',
    });
    res.json({ success: true, message: 'Logged out successfully' });
  } catch (err) {
    next(err);
  }
}

async function me(req, res, next) {
  try {
    const panRes = await executeQuery(
      `SELECT s.SaltpanId, s.PanNumber, s.PanName, s.AreaAcres, s.AreaHectares, s.Status
       FROM dbo.UserSaltpanAssignments usa
       INNER JOIN dbo.Saltpans s ON s.SaltpanId = usa.SaltpanId
       WHERE usa.UserId = @UserId AND usa.IsActive = 1 AND s.IsActive = 1
       ORDER BY s.PanNumber`,
      [{ name: 'UserId', type: sql.Int, value: req.user.userId }]
    );
    res.json({
      success: true,
      data: {
        ...req.user,
        assignedSaltpans: panRes.recordset,
      },
    });
  } catch (err) {
    next(err);
  }
}

async function changePassword(req, res, next) {
  try {
    await authService.changePassword({
      userId: req.user.userId,
      username: req.user.username,
      currentPassword: req.body.currentPassword,
      newPassword: req.body.newPassword,
      ipAddress: req.clientIp,
    });
    res.json({ success: true, message: 'Password updated successfully' });
  } catch (err) {
    next(err);
  }
}

async function requestPasswordReset(req, res, next) {
  try {
    const ipAddress = (req.headers['x-forwarded-for'] || req.ip || '').toString().split(',')[0].trim();
    const result = await authService.requestPasswordReset({
      usernameOrEmail: req.body.usernameOrEmail,
      reason: req.body.reason,
      ipAddress,
    });
    res.json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
}

async function getLoginHistory(req, res, next) {
  try {
    const { page, limit, offset } = parsePagination(req.query);
    const isMd = req.user.role === 'MD';
    const whereClause = isMd ? '1=1' : 'UserId = @UserId';
    const params = [
      { name: 'UserId', type: sql.Int, value: req.user.userId },
      { name: 'Offset', type: sql.Int, value: offset },
      { name: 'Limit', type: sql.Int, value: limit },
    ];
    const countRes = await executeQuery(`SELECT COUNT(*) AS Total FROM dbo.LoginHistory WHERE ${whereClause}`, params);
    const rowsRes = await executeQuery(
      `SELECT LoginId, UserId, Username, LoginStatus, IpAddress, UserAgent, FailureReason, LoggedAt
       FROM dbo.LoginHistory
       WHERE ${whereClause}
       ORDER BY LoggedAt DESC
       OFFSET @Offset ROWS FETCH NEXT @Limit ROWS ONLY`,
      params
    );
    res.json(paginatedResponse(rowsRes.recordset, countRes.recordset[0].Total, page, limit));
  } catch (err) {
    next(err);
  }
}

module.exports = {
  login,
  refresh,
  logout,
  me,
  changePassword,
  requestPasswordReset,
  getLoginHistory,
};
