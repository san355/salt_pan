const jwt = require('jsonwebtoken');
const config = require('../config/env');
const { executeQuery, sql } = require('../config/db');
const ApiError = require('../utils/apiError');

const AUTH_CACHE_TTL_MS = 30000;
const authUserCache = new Map();

/**
 * Verify JWT access token and attach fresh user, role, and assigned saltpans to req.user.
 * Uses a short 30s in-memory cache + single combined query to avoid remote DB round-trip bottlenecks.
 */
async function authenticate(req, res, next) {
  try {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
    if (!token) {
      throw new ApiError(401, 'Authentication token required');
    }

    let payload;
    try {
      payload = jwt.verify(token, config.jwt.secret);
    } catch (err) {
      throw new ApiError(401, err.name === 'TokenExpiredError' ? 'Access token expired' : 'Invalid access token');
    }

    const cached = authUserCache.get(payload.userId);
    if (cached && cached.expiresAt > Date.now()) {
      req.user = cached.user;
      req.clientIp = (req.headers['x-forwarded-for'] || req.ip || '').toString().split(',')[0].trim();
      return next();
    }

    const userRes = await executeQuery(
      `SELECT u.UserId, u.EmployeeId, u.Username, u.Email, u.FullName, u.IsActive, u.MustChangePassword, r.RoleName,
              (SELECT STRING_AGG(CAST(x.SaltpanId AS NVARCHAR(MAX)), ',')
               FROM (
                 SELECT DISTINCT usa.SaltpanId
                 FROM dbo.UserSaltpanAssignments usa
                 WHERE usa.UserId = u.UserId AND usa.IsActive = 1
                 UNION
                 SELECT DISTINCT s2.SaltpanId
                 FROM dbo.UserSaltpanAssignments usa
                 INNER JOIN dbo.LocationPlots lp ON lp.SaltpanId = usa.SaltpanId AND lp.IsActive = 1
                 INNER JOIN dbo.Saltpans s2 ON s2.PlotId = lp.PlotId AND s2.IsActive = 1
                 WHERE usa.UserId = u.UserId AND usa.IsActive = 1
               ) x) AS AssignedPanCsv
       FROM dbo.Users u
       INNER JOIN dbo.Roles r ON r.RoleId = u.RoleId
       WHERE u.UserId = @UserId`,
      [{ name: 'UserId', type: sql.Int, value: payload.userId }]
    );

    const user = userRes.recordset[0];
    if (!user || !user.IsActive) {
      authUserCache.delete(payload.userId);
      throw new ApiError(401, 'User account is inactive or no longer exists');
    }

    const assignedSaltpanIds = user.AssignedPanCsv
      ? user.AssignedPanCsv.split(',').map((id) => Number(id)).filter(Boolean)
      : [];

    const reqUser = {
      userId: user.UserId,
      employeeId: user.EmployeeId,
      username: user.Username,
      email: user.Email,
      fullName: user.FullName,
      role: user.RoleName,
      mustChangePassword: Boolean(user.MustChangePassword),
      assignedSaltpanIds,
    };

    authUserCache.set(payload.userId, { user: reqUser, expiresAt: Date.now() + AUTH_CACHE_TTL_MS });
    req.user = reqUser;
    req.clientIp = (req.headers['x-forwarded-for'] || req.ip || '').toString().split(',')[0].trim();
    next();
  } catch (err) {
    next(err);
  }
}

authenticate.invalidateAuthCache = (userId) => {
  if (userId) authUserCache.delete(Number(userId));
  else authUserCache.clear();
};

module.exports = authenticate;
