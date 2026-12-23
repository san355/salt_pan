const bcrypt = require('bcryptjs');
const { executeQuery, withTransaction, sql } = require('../config/db');
const ApiError = require('../utils/apiError');
const { logAudit } = require('../utils/auditLogger');
const { parsePagination, paginatedResponse } = require('../utils/queryPagination');
const authenticate = require('../middleware/auth');

async function listUsers(req, res, next) {
  try {
    const { page, limit, offset } = parsePagination(req.query);
    const search = (req.query.search || '').trim();
    const role = (req.query.role || '').trim();
    const isActive = req.query.isActive;

    const conditions = ["u.Username NOT LIKE '%__deleted_%'"];
    const params = [
      { name: 'Offset', type: sql.Int, value: offset },
      { name: 'Limit', type: sql.Int, value: limit },
    ];

    if (search) {
      conditions.push('(u.Username LIKE @Search OR u.FullName LIKE @Search OR u.Email LIKE @Search)');
      params.push({ name: 'Search', type: sql.NVarChar(150), value: `%${search}%` });
    }
    if (role) {
      conditions.push('r.RoleName = @RoleName');
      params.push({ name: 'RoleName', type: sql.NVarChar(30), value: role });
    }
    if (isActive === 'true' || isActive === 'false') {
      conditions.push('u.IsActive = @IsActive');
      params.push({ name: 'IsActive', type: sql.Bit, value: isActive === 'true' ? 1 : 0 });
    }

    const whereSql = conditions.join(' AND ');
    const countRes = await executeQuery(
      `SELECT COUNT(*) AS Total FROM dbo.Users u INNER JOIN dbo.Roles r ON r.RoleId = u.RoleId WHERE ${whereSql}`,
      params
    );
    const rowsRes = await executeQuery(
      `SELECT u.UserId, u.EmployeeId, u.Username, u.Email, u.FullName, r.RoleName,
              u.IsActive, u.MustChangePassword, u.LastLoginAt, u.CreatedAt
       FROM dbo.Users u
       INNER JOIN dbo.Roles r ON r.RoleId = u.RoleId
       WHERE ${whereSql}
       ORDER BY u.UserId
       OFFSET @Offset ROWS FETCH NEXT @Limit ROWS ONLY`,
      params
    );

    // Attach assigned saltpans
    const userIds = rowsRes.recordset.map((u) => u.UserId);
    let assignMap = {};
    if (userIds.length > 0) {
      const assignRes = await executeQuery(
        `SELECT usa.UserId, s.SaltpanId, s.PanNumber, s.PanName,
                lp.PlotId, lp.LocationCode, lp.PlotName, lp.PatthyCount, lp.TheppamCount
         FROM dbo.UserSaltpanAssignments usa
         INNER JOIN dbo.Saltpans s ON s.SaltpanId = usa.SaltpanId
         LEFT JOIN dbo.LocationPlots lp ON lp.SaltpanId = s.SaltpanId
         WHERE usa.IsActive = 1 AND usa.UserId IN (${userIds.join(',')})
         ORDER BY lp.LocationCode, lp.PlotOrder, s.PanNumber`
      );
      for (const row of assignRes.recordset) {
        if (!assignMap[row.UserId]) assignMap[row.UserId] = [];
        assignMap[row.UserId].push({
          SaltpanId: row.SaltpanId,
          PanNumber: row.PanNumber,
          PanName: row.PanName,
          PlotId: row.PlotId,
          LocationCode: row.LocationCode,
          PlotName: row.PlotName,
          PatthyCount: row.PatthyCount,
          TheppamCount: row.TheppamCount,
        });
      }
    }

    const enriched = rowsRes.recordset.map((u) => ({
      ...u,
      assignedSaltpans: assignMap[u.UserId] || [],
    }));

    res.json(paginatedResponse(enriched, countRes.recordset[0].Total, page, limit));
  } catch (err) {
    next(err);
  }
}

async function createUser(req, res, next) {
  try {
    const { employeeId, username, email, fullName, password, roleName, assignedSaltpanIds } = req.body;
    const effectiveEmail = (email && email.trim()) ? email.trim() : `${username.trim().toLowerCase().replace(/[^a-z0-9._-]/g, '')}@sbmgroup.in`;
    const passwordHash = await bcrypt.hash(password, 10);

    const createdUser = await withTransaction(async (tx, s) => {
      const roleRes = await new s.Request(tx)
        .input('RoleName', s.NVarChar(30), roleName)
        .query(`SELECT RoleId FROM dbo.Roles WHERE RoleName = @RoleName`);
      if (!roleRes.recordset[0]) throw new ApiError(400, 'Invalid role specified');

      const insertRes = await new s.Request(tx)
        .input('EmployeeId', s.Int, employeeId || null)
        .input('Username', s.NVarChar(60), username)
        .input('Email', s.NVarChar(150), effectiveEmail)
        .input('FullName', s.NVarChar(120), fullName)
        .input('PasswordHash', s.NVarChar(255), passwordHash)
        .input('RoleId', s.Int, roleRes.recordset[0].RoleId)
        .query(`
          INSERT INTO dbo.Users (EmployeeId, Username, Email, FullName, PasswordHash, RoleId)
          OUTPUT INSERTED.UserId, INSERTED.Username, INSERTED.Email, INSERTED.FullName, INSERTED.IsActive
          VALUES (@EmployeeId, @Username, @Email, @FullName, @PasswordHash, @RoleId)
        `);
      const newUser = insertRes.recordset[0];

      const uniquePanIds = [...new Set((assignedSaltpanIds || []).map(Number).filter((n) => Number.isInteger(n) && n > 0))];
      if (uniquePanIds.length > 0) {
        for (const panId of uniquePanIds) {
          await new s.Request(tx)
            .input('UserId', s.Int, newUser.UserId)
            .input('SaltpanId', s.Int, panId)
            .input('AssignedBy', s.Int, req.user.userId)
            .query(`
              MERGE dbo.UserSaltpanAssignments AS tgt
              USING (SELECT @UserId AS UserId, @SaltpanId AS SaltpanId) AS src
              ON tgt.UserId = src.UserId AND tgt.SaltpanId = src.SaltpanId
              WHEN MATCHED THEN UPDATE SET IsActive = 1, AssignedBy = @AssignedBy, AssignedAt = SYSUTCDATETIME()
              WHEN NOT MATCHED THEN INSERT (UserId, SaltpanId, AssignedBy) VALUES (@UserId, @SaltpanId, @AssignedBy);
            `);
        }
      }

      await logAudit({
        transaction: tx,
        userId: req.user.userId,
        username: req.user.username,
        action: 'CREATE',
        module: 'Users',
        recordId: newUser.UserId,
        newValue: { username, email: effectiveEmail, fullName, roleName, assignedSaltpanIds },
        ipAddress: req.clientIp,
      });

      return { ...newUser, RoleName: roleName };
    });

    res.status(201).json({ success: true, data: createdUser });
  } catch (err) {
    next(err);
  }
}

async function updateUser(req, res, next) {
  try {
    const targetUserId = parseInt(req.params.id, 10);
    const { fullName, email, roleName, employeeId, isActive, assignedSaltpanIds } = req.body;

    await withTransaction(async (tx, s) => {
      const existingRes = await new s.Request(tx)
        .input('UserId', s.Int, targetUserId)
        .query(`SELECT u.*, r.RoleName FROM dbo.Users u INNER JOIN dbo.Roles r ON r.RoleId = u.RoleId WHERE u.UserId = @UserId`);
      const existing = existingRes.recordset[0];
      if (!existing) throw new ApiError(404, 'User not found');

      let nextRoleId = existing.RoleId;
      if (roleName) {
        const rRes = await new s.Request(tx)
          .input('RoleName', s.NVarChar(30), roleName)
          .query(`SELECT RoleId FROM dbo.Roles WHERE RoleName = @RoleName`);
        if (!rRes.recordset[0]) throw new ApiError(400, 'Invalid role');
        nextRoleId = rRes.recordset[0].RoleId;
      }

      await new s.Request(tx)
        .input('UserId', s.Int, targetUserId)
        .input('FullName', s.NVarChar(120), fullName ?? existing.FullName)
        .input('Email', s.NVarChar(150), (email && email.trim()) ? email.trim() : existing.Email)
        .input('RoleId', s.Int, nextRoleId)
        .input('EmployeeId', s.Int, employeeId !== undefined ? employeeId : existing.EmployeeId)
        .input('IsActive', s.Bit, isActive !== undefined ? (isActive ? 1 : 0) : existing.IsActive)
        .query(`
          UPDATE dbo.Users
          SET FullName = @FullName, Email = @Email, RoleId = @RoleId, EmployeeId = @EmployeeId,
              IsActive = @IsActive, UpdatedAt = SYSUTCDATETIME()
          WHERE UserId = @UserId
        `);

      if (Array.isArray(assignedSaltpanIds)) {
        await new s.Request(tx)
          .input('UserId', s.Int, targetUserId)
          .query(`UPDATE dbo.UserSaltpanAssignments SET IsActive = 0 WHERE UserId = @UserId`);

        const uniqueUpdatePanIds = [...new Set((assignedSaltpanIds || []).map(Number).filter((n) => Number.isInteger(n) && n > 0))];
        for (const panId of uniqueUpdatePanIds) {
          await new s.Request(tx)
            .input('UserId', s.Int, targetUserId)
            .input('SaltpanId', s.Int, panId)
            .input('AssignedBy', s.Int, req.user.userId)
            .query(`
              MERGE dbo.UserSaltpanAssignments AS tgt
              USING (SELECT @UserId AS UserId, @SaltpanId AS SaltpanId) AS src
              ON tgt.UserId = src.UserId AND tgt.SaltpanId = src.SaltpanId
              WHEN MATCHED THEN UPDATE SET IsActive = 1, AssignedBy = @AssignedBy, AssignedAt = SYSUTCDATETIME()
              WHEN NOT MATCHED THEN INSERT (UserId, SaltpanId, AssignedBy) VALUES (@UserId, @SaltpanId, @AssignedBy);
            `);
        }
      }

      await logAudit({
        transaction: tx,
        userId: req.user.userId,
        username: req.user.username,
        action: 'UPDATE',
        module: 'Users',
        recordId: targetUserId,
        previousValue: { fullName: existing.FullName, email: existing.Email, role: existing.RoleName, isActive: existing.IsActive },
        newValue: { fullName, email, roleName, isActive, assignedSaltpanIds },
        ipAddress: req.clientIp,
      });
    });

    authenticate.invalidateAuthCache(targetUserId);
    res.json({ success: true, message: 'User updated successfully' });
  } catch (err) {
    next(err);
  }
}

async function listSupervisorPanAssignments(req, res, next) {
  try {
    const usersRes = await executeQuery(`
      SELECT u.UserId, u.Username, u.FullName, u.Email, u.IsActive, r.RoleName
      FROM dbo.Users u
      INNER JOIN dbo.Roles r ON r.RoleId = u.RoleId
      WHERE r.RoleName IN ('SUPERVISOR', 'MANAGER') AND u.Username NOT LIKE '%__deleted_%'
      ORDER BY CASE WHEN r.RoleName = 'MANAGER' THEN 0 ELSE 1 END, u.FullName
    `);
    const assignmentsRes = await executeQuery(`
      SELECT usa.UserId, s.SaltpanId, s.PanNumber, s.PanName,
             lp.LocationCode, lp.PlotName, lp.PatthyCount, lp.TheppamCount, lp.TheppamHasStar
      FROM dbo.UserSaltpanAssignments usa
      INNER JOIN dbo.Saltpans s ON s.SaltpanId = usa.SaltpanId
      LEFT JOIN dbo.LocationPlots lp ON lp.SaltpanId = s.SaltpanId
      WHERE usa.IsActive = 1 AND s.IsActive = 1
      ORDER BY usa.UserId, lp.LocationCode, lp.PlotOrder
    `);
    const assignmentsByUser = new Map();
    for (const assignment of assignmentsRes.recordset) {
      if (!assignmentsByUser.has(assignment.UserId)) assignmentsByUser.set(assignment.UserId, []);
      assignmentsByUser.get(assignment.UserId).push(assignment);
    }

    res.json({
      success: true,
      data: usersRes.recordset.map((user) => ({
        ...user,
        assignedSaltpans: assignmentsByUser.get(user.UserId) || [],
      })),
    });
  } catch (err) {
    next(err);
  }
}

async function updateSupervisorPanAssignments(req, res, next) {
  try {
    const targetUserId = parseInt(req.params.id, 10);
    if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
      throw new ApiError(400, 'A valid Supervisor user ID is required');
    }
    const assignedSaltpanIds = [...new Set((req.body.assignedSaltpanIds || []).map(Number).filter((n) => Number.isInteger(n) && n > 0))];

    await withTransaction(async (tx, s) => {
      const userRes = await new s.Request(tx)
        .input('UserId', s.Int, targetUserId)
        .query(`
          SELECT u.UserId, u.Username, r.RoleName
          FROM dbo.Users u
          INNER JOIN dbo.Roles r ON r.RoleId = u.RoleId
          WHERE u.UserId = @UserId
        `);
      const target = userRes.recordset[0];
      if (!target) throw new ApiError(404, 'User not found');
      if (!['SUPERVISOR', 'MANAGER', 'PA'].includes(target.RoleName)) {
        throw new ApiError(400, 'Pan assignments can only be changed for Supervisor, Manager, or PA accounts');
      }

      const currentRes = await new s.Request(tx)
        .input('UserId', s.Int, targetUserId)
        .query(`SELECT SaltpanId FROM dbo.UserSaltpanAssignments WHERE UserId = @UserId AND IsActive = 1`);
      const currentIds = currentRes.recordset.map((row) => row.SaltpanId);
      if (assignedSaltpanIds.length) {
        const validRes = await new s.Request(tx)
          .query(`
            SELECT s.SaltpanId
            FROM dbo.Saltpans s
            INNER JOIN dbo.LocationPlots lp ON lp.SaltpanId = s.SaltpanId
            WHERE s.IsActive = 1
          `);
        const validIds = new Set(validRes.recordset.map((row) => row.SaltpanId));
        if (assignedSaltpanIds.some((id) => !validIds.has(id))) {
          throw new ApiError(400, 'Only active source Location/Plot records can be assigned');
        }
      }

      await new s.Request(tx)
        .input('UserId', s.Int, targetUserId)
        .query(`UPDATE dbo.UserSaltpanAssignments SET IsActive = 0 WHERE UserId = @UserId`);
      for (const saltpanId of assignedSaltpanIds) {
        await new s.Request(tx)
          .input('UserId', s.Int, targetUserId)
          .input('SaltpanId', s.Int, saltpanId)
          .input('AssignedBy', s.Int, req.user.userId)
          .query(`
            MERGE dbo.UserSaltpanAssignments AS target
            USING (SELECT @UserId AS UserId, @SaltpanId AS SaltpanId) AS source
            ON target.UserId = source.UserId AND target.SaltpanId = source.SaltpanId
            WHEN MATCHED THEN
              UPDATE SET IsActive = 1, AssignedBy = @AssignedBy, AssignedAt = SYSUTCDATETIME()
            WHEN NOT MATCHED THEN
              INSERT (UserId, SaltpanId, AssignedBy) VALUES (@UserId, @SaltpanId, @AssignedBy);
          `);
      }

      await logAudit({
        transaction: tx,
        userId: req.user.userId,
        username: req.user.username,
        action: 'SUPERVISOR_PAN_ASSIGNMENTS_UPDATED',
        module: 'UserSaltpanAssignments',
        recordId: targetUserId,
        previousValue: currentIds,
        newValue: assignedSaltpanIds,
        ipAddress: req.clientIp,
      });
    });

    authenticate.invalidateAuthCache(targetUserId);
    res.json({ success: true, message: 'Supervisor pan assignments updated' });
  } catch (err) {
    next(err);
  }
}

async function adminResetPassword(req, res, next) {
  try {
    const targetUserId = parseInt(req.params.id, 10);
    const { newPassword, mustChangePassword } = req.body;
    const passwordHash = await bcrypt.hash(newPassword, 10);

    await withTransaction(async (tx, s) => {
      const check = await new s.Request(tx)
        .input('UserId', s.Int, targetUserId)
        .query(`SELECT UserId, Username FROM dbo.Users WHERE UserId = @UserId`);
      if (!check.recordset[0]) throw new ApiError(404, 'User not found');

      await new s.Request(tx)
        .input('UserId', s.Int, targetUserId)
        .input('PasswordHash', s.NVarChar(255), passwordHash)
        .input('MustChangePassword', s.Bit, mustChangePassword ? 1 : 0)
        .query(`
          UPDATE dbo.Users
          SET PasswordHash = @PasswordHash, MustChangePassword = @MustChangePassword, UpdatedAt = SYSUTCDATETIME()
          WHERE UserId = @UserId
        `);

      await new s.Request(tx)
        .input('UserId', s.Int, targetUserId)
        .query(`UPDATE dbo.RefreshTokens SET RevokedAt = SYSUTCDATETIME() WHERE UserId = @UserId AND RevokedAt IS NULL`);

      await logAudit({
        transaction: tx,
        userId: req.user.userId,
        username: req.user.username,
        action: 'ADMIN_PASSWORD_RESET',
        module: 'Users',
        recordId: targetUserId,
        changeReason: 'MD administrator reset user password',
        ipAddress: req.clientIp,
      });
    });

    res.json({ success: true, message: 'Password reset successfully' });
  } catch (err) {
    next(err);
  }
}

async function deleteUser(req, res, next) {
  try {
    const targetUserId = Number(req.params.id);
    if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
      throw new ApiError(400, 'Invalid UserId');
    }
    if (Number(req.user.userId) === targetUserId) {
      throw new ApiError(400, 'You cannot delete your own account');
    }

    const deleted = await withTransaction(async (tx, s) => {
      const existingRes = await new s.Request(tx)
        .input('UserId', s.Int, targetUserId)
        .query(`SELECT UserId, Username, FullName, IsActive FROM dbo.Users WHERE UserId = @UserId AND Username NOT LIKE '%__deleted_%'`);
      const existing = existingRes.recordset[0];
      if (!existing) throw new ApiError(404, 'User not found');

      const archivedUsername = `${existing.Username}__deleted_${targetUserId}`.slice(0, 80);

      await new s.Request(tx)
        .input('UserId', s.Int, targetUserId)
        .input('Username', s.NVarChar(80), archivedUsername)
        .query(`
          UPDATE dbo.Users
          SET IsActive = 0, Username = @Username, UpdatedAt = SYSUTCDATETIME()
          WHERE UserId = @UserId
        `);

      await new s.Request(tx)
        .input('UserId', s.Int, targetUserId)
        .query(`UPDATE dbo.UserSaltpanAssignments SET IsActive = 0 WHERE UserId = @UserId AND IsActive = 1`);

      await new s.Request(tx)
        .input('UserId', s.Int, targetUserId)
        .query(`UPDATE dbo.RefreshTokens SET RevokedAt = SYSUTCDATETIME() WHERE UserId = @UserId AND RevokedAt IS NULL`);

      await logAudit({
        transaction: tx,
        userId: req.user.userId,
        username: req.user.username,
        action: 'DELETE',
        module: 'Users',
        recordId: targetUserId,
        oldValue: existing,
        ipAddress: req.clientIp,
      });

      return existing;
    });

    if (typeof authenticate.clearAuthUserCache === 'function') {
      authenticate.clearAuthUserCache(targetUserId);
    }

    res.json({ success: true, message: `User ${deleted.Username} deleted`, data: { UserId: targetUserId } });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  listUsers,
  createUser,
  updateUser,
  deleteUser,
  listSupervisorPanAssignments,
  updateSupervisorPanAssignments,
  adminResetPassword,
};
