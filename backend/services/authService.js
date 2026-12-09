const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const config = require('../config/env');
const { executeQuery, withTransaction, sql } = require('../config/db');
const ApiError = require('../utils/apiError');
const { logAudit } = require('../utils/auditLogger');
const { createNotification } = require('../utils/notificationHelper');

function hashToken(rawToken) {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

function signAccessToken(user) {
  return jwt.sign(
    { userId: user.UserId, username: user.Username, role: user.RoleName },
    config.jwt.secret,
    { expiresIn: config.jwt.expiresIn }
  );
}

function signRefreshToken(user) {
  return jwt.sign(
    { userId: user.UserId, type: 'refresh' },
    config.jwt.refreshSecret,
    { expiresIn: config.jwt.refreshExpiresIn }
  );
}

function parseExpiryToDate(expiresIn) {
  const match = String(expiresIn).match(/^(\d+)([smhd])$/);
  const now = Date.now();
  if (!match) return new Date(now + 7 * 24 * 60 * 60 * 1000);
  const val = parseInt(match[1], 10);
  const unitMs = { s: 1000, m: 60000, h: 3600000, d: 86400000 }[match[2]];
  return new Date(now + val * unitMs);
}

async function recordLoginAttempt({ userId = null, username, status, ipAddress, userAgent, reason = null }) {
  await executeQuery(
    `INSERT INTO dbo.LoginHistory (UserId, Username, LoginStatus, IpAddress, UserAgent, FailureReason)
     VALUES (@UserId, @Username, @LoginStatus, @IpAddress, @UserAgent, @FailureReason)`,
    [
      { name: 'UserId', type: sql.Int, value: userId },
      { name: 'Username', type: sql.NVarChar(60), value: username },
      { name: 'LoginStatus', type: sql.NVarChar(20), value: status },
      { name: 'IpAddress', type: sql.NVarChar(64), value: ipAddress || null },
      { name: 'UserAgent', type: sql.NVarChar(255), value: (userAgent || '').slice(0, 255) || null },
      { name: 'FailureReason', type: sql.NVarChar(255), value: reason },
    ]
  );
}

async function login({ username, password, ipAddress, userAgent }) {
  const res = await executeQuery(
    `SELECT u.UserId, u.EmployeeId, u.Username, u.Email, u.FullName, u.PasswordHash, u.IsActive, u.MustChangePassword, r.RoleName
     FROM dbo.Users u
     INNER JOIN dbo.Roles r ON r.RoleId = u.RoleId
     WHERE u.Username = @Login OR u.Email = @Login`,
    [{ name: 'Login', type: sql.NVarChar(150), value: username }]
  );

  const user = res.recordset[0];
  if (!user) {
    await recordLoginAttempt({ username, status: 'FAILED', ipAddress, userAgent, reason: 'User not found' });
    throw new ApiError(401, 'Invalid credentials');
  }

  if (!user.IsActive) {
    await recordLoginAttempt({ userId: user.UserId, username: user.Username, status: 'FAILED', ipAddress, userAgent, reason: 'Account deactivated' });
    throw new ApiError(403, 'Account is deactivated. Contact MD administrator.');
  }

  const isValid = await bcrypt.compare(password, user.PasswordHash);
  if (!isValid) {
    await recordLoginAttempt({ userId: user.UserId, username: user.Username, status: 'FAILED', ipAddress, userAgent, reason: 'Invalid password' });
    throw new ApiError(401, 'Invalid credentials');
  }

  const accessToken = signAccessToken(user);
  const refreshToken = signRefreshToken(user);
  const refreshHash = hashToken(refreshToken);
  const expiresAt = parseExpiryToDate(config.jwt.refreshExpiresIn);

  await withTransaction(async (tx, s) => {
    await new s.Request(tx)
      .input('UserId', s.Int, user.UserId)
      .input('TokenHash', s.NVarChar(255), refreshHash)
      .input('ExpiresAt', s.DateTime2(3), expiresAt)
      .input('IpAddress', s.NVarChar(64), ipAddress || null)
      .input('UserAgent', s.NVarChar(255), (userAgent || '').slice(0, 255) || null)
      .query(`
        INSERT INTO dbo.RefreshTokens (UserId, TokenHash, ExpiresAt, IpAddress, UserAgent)
        VALUES (@UserId, @TokenHash, @ExpiresAt, @IpAddress, @UserAgent)
      `);

    await new s.Request(tx)
      .input('UserId', s.Int, user.UserId)
      .query(`UPDATE dbo.Users SET LastLoginAt = SYSUTCDATETIME(), UpdatedAt = SYSUTCDATETIME() WHERE UserId = @UserId`);
  });

  await recordLoginAttempt({ userId: user.UserId, username: user.Username, status: 'SUCCESS', ipAddress, userAgent });

  const panRes = await executeQuery(
    `SELECT s.SaltpanId, s.PanNumber, s.PanName
     FROM dbo.UserSaltpanAssignments usa
     INNER JOIN dbo.Saltpans s ON s.SaltpanId = usa.SaltpanId
     WHERE usa.UserId = @UserId AND usa.IsActive = 1 AND s.IsActive = 1`,
    [{ name: 'UserId', type: sql.Int, value: user.UserId }]
  );

  return {
    accessToken,
    refreshToken,
    user: {
      userId: user.UserId,
      employeeId: user.EmployeeId,
      username: user.Username,
      email: user.Email,
      fullName: user.FullName,
      role: user.RoleName,
      mustChangePassword: Boolean(user.MustChangePassword),
      assignedSaltpans: panRes.recordset,
    },
  };
}

async function refresh({ refreshToken, ipAddress, userAgent }) {
  let payload;
  try {
    payload = jwt.verify(refreshToken, config.jwt.refreshSecret);
  } catch (err) {
    throw new ApiError(401, 'Invalid or expired refresh token');
  }

  const tokenHash = hashToken(refreshToken);
  const res = await executeQuery(
    `SELECT rt.TokenId, rt.UserId, rt.ExpiresAt, rt.RevokedAt,
            u.Username, u.Email, u.FullName, u.IsActive, u.MustChangePassword, u.EmployeeId, r.RoleName
     FROM dbo.RefreshTokens rt
     INNER JOIN dbo.Users u ON u.UserId = rt.UserId
     INNER JOIN dbo.Roles r ON r.RoleId = u.RoleId
     WHERE rt.TokenHash = @TokenHash`,
    [{ name: 'TokenHash', type: sql.NVarChar(255), value: tokenHash }]
  );

  const row = res.recordset[0];
  if (!row || row.RevokedAt || new Date(row.ExpiresAt) < new Date()) {
    throw new ApiError(401, 'Refresh token revoked or expired');
  }
  if (!row.IsActive) {
    throw new ApiError(403, 'User account is deactivated');
  }

  const newAccessToken = signAccessToken(row);
  const newRefreshToken = signRefreshToken(row);
  const newHash = hashToken(newRefreshToken);
  const newExpires = parseExpiryToDate(config.jwt.refreshExpiresIn);

  await withTransaction(async (tx, s) => {
    await new s.Request(tx)
      .input('TokenId', s.Int, row.TokenId)
      .query(`UPDATE dbo.RefreshTokens SET RevokedAt = SYSUTCDATETIME() WHERE TokenId = @TokenId`);

    await new s.Request(tx)
      .input('UserId', s.Int, row.UserId)
      .input('TokenHash', s.NVarChar(255), newHash)
      .input('ExpiresAt', s.DateTime2(3), newExpires)
      .input('IpAddress', s.NVarChar(64), ipAddress || null)
      .input('UserAgent', s.NVarChar(255), (userAgent || '').slice(0, 255) || null)
      .query(`
        INSERT INTO dbo.RefreshTokens (UserId, TokenHash, ExpiresAt, IpAddress, UserAgent)
        VALUES (@UserId, @TokenHash, @ExpiresAt, @IpAddress, @UserAgent)
      `);
  });

  return {
    accessToken: newAccessToken,
    refreshToken: newRefreshToken,
  };
}

async function logout({ userId, username, refreshToken, ipAddress, userAgent }) {
  if (refreshToken) {
    const tokenHash = hashToken(refreshToken);
    await executeQuery(
      `UPDATE dbo.RefreshTokens SET RevokedAt = SYSUTCDATETIME() WHERE TokenHash = @TokenHash AND RevokedAt IS NULL`,
      [{ name: 'TokenHash', type: sql.NVarChar(255), value: tokenHash }]
    );
  }
  if (username) {
    await recordLoginAttempt({ userId, username, status: 'LOGOUT', ipAddress, userAgent });
  }
}

async function changePassword({ userId, username, currentPassword, newPassword, ipAddress }) {
  const res = await executeQuery(
    `SELECT PasswordHash FROM dbo.Users WHERE UserId = @UserId`,
    [{ name: 'UserId', type: sql.Int, value: userId }]
  );
  const user = res.recordset[0];
  if (!user) throw new ApiError(404, 'User not found');

  const ok = await bcrypt.compare(currentPassword, user.PasswordHash);
  if (!ok) throw new ApiError(400, 'Current password is incorrect');

  const newHash = await bcrypt.hash(newPassword, 10);
  await withTransaction(async (tx, s) => {
    await new s.Request(tx)
      .input('UserId', s.Int, userId)
      .input('PasswordHash', s.NVarChar(255), newHash)
      .query(`UPDATE dbo.Users SET PasswordHash = @PasswordHash, MustChangePassword = 0, UpdatedAt = SYSUTCDATETIME() WHERE UserId = @UserId`);

    await new s.Request(tx)
      .input('UserId', s.Int, userId)
      .query(`UPDATE dbo.RefreshTokens SET RevokedAt = SYSUTCDATETIME() WHERE UserId = @UserId AND RevokedAt IS NULL`);

    await logAudit({
      transaction: tx,
      userId,
      username,
      action: 'PASSWORD_CHANGE',
      module: 'Users',
      recordId: userId,
      changeReason: 'User changed own password',
      ipAddress,
    });
  });
}

async function requestPasswordReset({ usernameOrEmail, reason, ipAddress }) {
  const res = await executeQuery(
    `SELECT UserId, Username, FullName FROM dbo.Users WHERE Username = @Key OR Email = @Key`,
    [{ name: 'Key', type: sql.NVarChar(150), value: usernameOrEmail }]
  );
  const user = res.recordset[0];
  if (user) {
    await createNotification({
      roleTarget: 'MD',
      title: 'Password Reset Requested',
      message: `User ${user.FullName} (${user.Username}) requested a password reset. ${reason ? `Reason: ${reason}` : ''}`,
      notificationType: 'ALERT',
      relatedModule: 'Users',
      relatedRecordId: user.UserId,
    });
    await logAudit({
      userId: user.UserId,
      username: user.Username,
      action: 'PASSWORD_RESET_REQUEST',
      module: 'Users',
      recordId: user.UserId,
      changeReason: reason || 'Self-service reset requested for MD approval',
      ipAddress,
    });
  }
  return { message: 'If the account exists, a password reset request has been sent to the MD administrator.' };
}

module.exports = {
  login,
  refresh,
  logout,
  changePassword,
  requestPasswordReset,
};
