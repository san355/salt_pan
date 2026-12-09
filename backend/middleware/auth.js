const jwt = require('jsonwebtoken');
const config = require('../config/env');
const { executeQuery, sql } = require('../config/db');
const ApiError = require('../utils/apiError');

/**
 * Verify JWT access token and attach fresh user, role, and assigned saltpans to req.user.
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

    const userRes = await executeQuery(
      `SELECT u.UserId, u.EmployeeId, u.Username, u.Email, u.FullName, u.IsActive, u.MustChangePassword, r.RoleName
       FROM dbo.Users u
       INNER JOIN dbo.Roles r ON r.RoleId = u.RoleId
       WHERE u.UserId = @UserId`,
      [{ name: 'UserId', type: sql.Int, value: payload.userId }]
    );

    const user = userRes.recordset[0];
    if (!user || !user.IsActive) {
      throw new ApiError(401, 'User account is inactive or no longer exists');
    }

    const panRes = await executeQuery(
      `SELECT SaltpanId FROM dbo.UserSaltpanAssignments WHERE UserId = @UserId AND IsActive = 1`,
      [{ name: 'UserId', type: sql.Int, value: user.UserId }]
    );

    req.user = {
      userId: user.UserId,
      employeeId: user.EmployeeId,
      username: user.Username,
      email: user.Email,
      fullName: user.FullName,
      role: user.RoleName,
      mustChangePassword: Boolean(user.MustChangePassword),
      assignedSaltpanIds: panRes.recordset.map((r) => r.SaltpanId),
    };
    req.clientIp = (req.headers['x-forwarded-for'] || req.ip || '').toString().split(',')[0].trim();
    next();
  } catch (err) {
    next(err);
  }
}

module.exports = authenticate;
