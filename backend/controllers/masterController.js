const { executeQuery, withTransaction, sql } = require('../config/db');
const ApiError = require('../utils/apiError');
const { logAudit } = require('../utils/auditLogger');
const { parsePagination, paginatedResponse } = require('../utils/queryPagination');
const { acresToHectares, hectaresToAcres } = require('../utils/calculations');
const { getSaltpanScopeFilter, hasSaltpanAccess } = require('../middleware/rbac');

// --- HELPER: Resolve land measurement pair ---
function resolveAreaPair(areaAcres, areaHectares) {
  const acres = areaAcres ? Number(areaAcres) : hectaresToAcres(areaHectares);
  const hectares = areaHectares ? Number(areaHectares) : acresToHectares(areaAcres);
  return { acres, hectares };
}

// ============================================================================
// A. SALTPAN MASTER
// ============================================================================
async function listSaltpans(req, res, next) {
  try {
    const { page, limit, offset } = parsePagination(req.query);
    const search = (req.query.search || '').trim();
    const status = (req.query.status || '').trim();
    const panType = (req.query.panType || '').trim();
    const panCategory = (req.query.panCategory || '').trim();
    const includeInactive = req.query.includeInactive === 'true';

    const scope = getSaltpanScopeFilter(req.user, 's.SaltpanId');
    const conditions = [scope.clause];
    const params = [
      { name: 'Offset', type: sql.Int, value: offset },
      { name: 'Limit', type: sql.Int, value: limit },
    ];

    if (!includeInactive) conditions.push('s.IsActive = 1');
    if (search) {
      conditions.push('(s.PanNumber LIKE @Search OR s.PanName LIKE @Search OR s.Location LIKE @Search OR lp.LocationCode LIKE @Search OR lp.PlotName LIKE @Search)');
      params.push({ name: 'Search', type: sql.NVarChar(150), value: `%${search}%` });
    }
    if (status) {
      conditions.push('s.Status = @Status');
      params.push({ name: 'Status', type: sql.NVarChar(20), value: status });
    }
    if (panType) {
      conditions.push('s.PanType = @PanType');
      params.push({ name: 'PanType', type: sql.NVarChar(30), value: panType });
    }
    if (panCategory) {
      conditions.push('s.PanCategory = @PanCategory');
      params.push({ name: 'PanCategory', type: sql.NVarChar(30), value: panCategory });
    }

    const whereSql = conditions.join(' AND ');
    const countRes = await executeQuery(
      `SELECT COUNT(*) AS Total
       FROM dbo.Saltpans s
       LEFT JOIN dbo.LocationPlots lp ON lp.SaltpanId = s.SaltpanId
       WHERE ${whereSql}`,
      params
    );
    const rowsRes = await executeQuery(
      `SELECT s.*,
        lp.PlotId, lp.LocationCode, lp.LocationName, lp.PlotName,
        lp.PatthyCount, lp.TheppamCount, lp.TheppamHasStar, lp.HasTheppamData,
        lp.PanHeightM, lp.PanWidthM,
        (SELECT STRING_AGG(CAST(u.FullName AS NVARCHAR(MAX)), ', ')
         FROM dbo.UserSaltpanAssignments usa
         INNER JOIN dbo.Users u ON u.UserId = usa.UserId
         INNER JOIN dbo.Roles r ON r.RoleId = u.RoleId
         WHERE usa.SaltpanId = s.SaltpanId AND usa.IsActive = 1 AND r.RoleName = 'SUPERVISOR') AS AssignedSupervisors
       FROM dbo.Saltpans s
       LEFT JOIN dbo.LocationPlots lp ON lp.SaltpanId = s.SaltpanId
       WHERE ${whereSql}
       ORDER BY s.PanNumber
       OFFSET @Offset ROWS FETCH NEXT @Limit ROWS ONLY`,
      params
    );

    res.json(paginatedResponse(rowsRes.recordset, countRes.recordset[0].Total, page, limit));
  } catch (err) {
    next(err);
  }
}

async function getSaltpan(req, res, next) {
  try {
    const id = parseInt(req.params.id, 10);
    if (!hasSaltpanAccess(req.user, id)) {
      throw new ApiError(403, 'Access denied for this saltpan');
    }
    const result = await executeQuery(
      `SELECT s.*, lp.PlotId, lp.LocationCode, lp.LocationName, lp.PlotName,
              lp.PatthyCount, lp.TheppamCount, lp.TheppamHasStar, lp.HasTheppamData,
              lp.PanHeightM, lp.PanWidthM
       FROM dbo.Saltpans s
       LEFT JOIN dbo.LocationPlots lp ON lp.SaltpanId = s.SaltpanId
       WHERE s.SaltpanId = @Id`,
      [
      { name: 'Id', type: sql.Int, value: id },
      ]
    );
    if (!result.recordset[0]) throw new ApiError(404, 'Saltpan not found');

    const supRes = await executeQuery(
      `SELECT u.UserId, u.Username, u.FullName, r.RoleName
       FROM dbo.UserSaltpanAssignments usa
       INNER JOIN dbo.Users u ON u.UserId = usa.UserId
       INNER JOIN dbo.Roles r ON r.RoleId = u.RoleId
       WHERE usa.SaltpanId = @Id AND usa.IsActive = 1`,
      [{ name: 'Id', type: sql.Int, value: id }]
    );

    res.json({ success: true, data: { ...result.recordset[0], assignedUsers: supRes.recordset } });
  } catch (err) {
    next(err);
  }
}

async function createSaltpan(req, res, next) {
  try {
    const b = req.body;
    const { acres, hectares } = resolveAreaPair(b.areaAcres, b.areaHectares);

    const created = await withTransaction(async (tx, s) => {
      const insertRes = await new s.Request(tx)
        .input('PanNumber', s.NVarChar(30), b.panNumber)
        .input('PanName', s.NVarChar(120), b.panName)
        .input('AreaAcres', s.Decimal(12, 4), acres)
        .input('AreaHectares', s.Decimal(12, 4), hectares)
        .input('PanType', s.NVarChar(30), b.panType)
        .input('CapacityKL', s.Decimal(14, 2), b.capacityKL)
        .input('CurrentWaterLevelCm', s.Decimal(10, 2), b.currentWaterLevelCm ?? 0)
        .input('CurrentWaterVolKL', s.Decimal(14, 2), b.currentWaterVolKL ?? 0)
        .input('Location', s.NVarChar(150), b.location)
        .input('Status', s.NVarChar(20), b.status ?? 'ACTIVE')
        .input('OpeningDate', s.Date, b.openingDate)
        .input('Remarks', s.NVarChar(500), b.remarks || null)
        .query(`
          INSERT INTO dbo.Saltpans
            (PanNumber, PanName, AreaAcres, AreaHectares, PanType, CapacityKL, CurrentWaterLevelCm, CurrentWaterVolKL, Location, Status, OpeningDate, Remarks)
          OUTPUT INSERTED.*
          VALUES
            (@PanNumber, @PanName, @AreaAcres, @AreaHectares, @PanType, @CapacityKL, @CurrentWaterLevelCm, @CurrentWaterVolKL, @Location, @Status, @OpeningDate, @Remarks)
        `);

      const pan = insertRes.recordset[0];
      if (Array.isArray(b.assignedSupervisorIds)) {
        for (const uid of b.assignedSupervisorIds) {
          await new s.Request(tx)
            .input('UserId', s.Int, uid)
            .input('SaltpanId', s.Int, pan.SaltpanId)
            .input('AssignedBy', s.Int, req.user.userId)
            .query(`INSERT INTO dbo.UserSaltpanAssignments (UserId, SaltpanId, AssignedBy) VALUES (@UserId, @SaltpanId, @AssignedBy)`);
        }
      }

      await logAudit({
        transaction: tx,
        userId: req.user.userId,
        username: req.user.username,
        action: 'CREATE',
        module: 'Saltpans',
        recordId: pan.SaltpanId,
        newValue: pan,
        ipAddress: req.clientIp,
      });

      return pan;
    });

    res.status(201).json({ success: true, data: created });
  } catch (err) {
    next(err);
  }
}

async function updateSaltpan(req, res, next) {
  try {
    const id = parseInt(req.params.id, 10);
    const b = req.body;
    const { acres, hectares } = resolveAreaPair(b.areaAcres, b.areaHectares);

    const updated = await withTransaction(async (tx, s) => {
      const oldRes = await new s.Request(tx).input('Id', s.Int, id).query(`SELECT * FROM dbo.Saltpans WHERE SaltpanId = @Id`);
      const prev = oldRes.recordset[0];
      if (!prev) throw new ApiError(404, 'Saltpan not found');

      const updRes = await new s.Request(tx)
        .input('Id', s.Int, id)
        .input('PanNumber', s.NVarChar(30), b.panNumber)
        .input('PanName', s.NVarChar(120), b.panName)
        .input('AreaAcres', s.Decimal(12, 4), acres)
        .input('AreaHectares', s.Decimal(12, 4), hectares)
        .input('PanType', s.NVarChar(30), b.panType)
        .input('CapacityKL', s.Decimal(14, 2), b.capacityKL)
        .input('Location', s.NVarChar(150), b.location)
        .input('Status', s.NVarChar(20), b.status ?? prev.Status)
        .input('OpeningDate', s.Date, b.openingDate)
        .input('Remarks', s.NVarChar(500), b.remarks ?? null)
        .query(`
          UPDATE dbo.Saltpans
          SET PanNumber = @PanNumber, PanName = @PanName, AreaAcres = @AreaAcres, AreaHectares = @AreaHectares,
              PanType = @PanType, CapacityKL = @CapacityKL, Location = @Location, Status = @Status,
              OpeningDate = @OpeningDate, Remarks = @Remarks, UpdatedAt = SYSUTCDATETIME()
          OUTPUT INSERTED.*
          WHERE SaltpanId = @Id
        `);

      if (Array.isArray(b.assignedSupervisorIds)) {
        await new s.Request(tx)
          .input('SaltpanId', s.Int, id)
          .query(`
            UPDATE usa SET usa.IsActive = 0
            FROM dbo.UserSaltpanAssignments usa
            INNER JOIN dbo.Users u ON u.UserId = usa.UserId
            INNER JOIN dbo.Roles r ON r.RoleId = u.RoleId
            WHERE usa.SaltpanId = @SaltpanId AND r.RoleName = 'SUPERVISOR'
          `);

        for (const uid of b.assignedSupervisorIds) {
          await new s.Request(tx)
            .input('UserId', s.Int, uid)
            .input('SaltpanId', s.Int, id)
            .input('AssignedBy', s.Int, req.user.userId)
            .query(`
              MERGE dbo.UserSaltpanAssignments AS tgt
              USING (SELECT @UserId AS UserId, @SaltpanId AS SaltpanId) AS src
              ON tgt.UserId = src.UserId AND tgt.SaltpanId = src.SaltpanId
              WHEN MATCHED THEN UPDATE SET IsActive = 1, AssignedBy = @AssignedBy
              WHEN NOT MATCHED THEN INSERT (UserId, SaltpanId, AssignedBy) VALUES (@UserId, @SaltpanId, @AssignedBy);
            `);
        }
      }

      await logAudit({
        transaction: tx,
        userId: req.user.userId,
        username: req.user.username,
        action: 'UPDATE',
        module: 'Saltpans',
        recordId: id,
        previousValue: prev,
        newValue: updRes.recordset[0],
        ipAddress: req.clientIp,
      });

      return updRes.recordset[0];
    });

    res.json({ success: true, data: updated });
  } catch (err) {
    next(err);
  }
}

// Generic status activation/deactivation helper for master tables
function createStatusToggleHandler(tableName, pkCol, moduleName) {
  return async (req, res, next) => {
    try {
      const id = parseInt(req.params.id, 10);
      const { isActive, status } = req.body;
      const nextStatus = status || (isActive ? 'ACTIVE' : 'INACTIVE');

      await withTransaction(async (tx, s) => {
        const oldRes = await new s.Request(tx)
          .input('Id', s.Int, id)
          .query(`SELECT IsActive, Status FROM dbo.${tableName} WHERE ${pkCol} = @Id`);
        const prev = oldRes.recordset[0];
        if (!prev) throw new ApiError(404, `${moduleName} record not found`);

        await new s.Request(tx)
          .input('Id', s.Int, id)
          .input('IsActive', s.Bit, isActive ? 1 : 0)
          .input('Status', s.NVarChar(30), nextStatus)
          .query(`UPDATE dbo.${tableName} SET IsActive = @IsActive, Status = @Status, UpdatedAt = SYSUTCDATETIME() WHERE ${pkCol} = @Id`);

        await logAudit({
          transaction: tx,
          userId: req.user.userId,
          username: req.user.username,
          action: isActive ? 'ACTIVATE' : 'DEACTIVATE',
          module: moduleName,
          recordId: id,
          previousValue: prev,
          newValue: { IsActive: isActive, Status: nextStatus },
          ipAddress: req.clientIp,
        });
      });

      res.json({ success: true, message: `${moduleName} status updated` });
    } catch (err) {
      next(err);
    }
  };
}

// ============================================================================
// B. RESERVOIR MASTER
// ============================================================================
async function listReservoirs(req, res, next) {
  try {
    const { page, limit, offset } = parsePagination(req.query);
    const search = (req.query.search || '').trim();
    const includeInactive = req.query.includeInactive === 'true';
    const conds = [includeInactive ? '1=1' : 'IsActive = 1'];
    const params = [
      { name: 'Offset', type: sql.Int, value: offset },
      { name: 'Limit', type: sql.Int, value: limit },
    ];
    if (search) {
      conds.push('(ReservoirCode LIKE @Search OR ReservoirName LIKE @Search OR Location LIKE @Search)');
      params.push({ name: 'Search', type: sql.NVarChar(150), value: `%${search}%` });
    }
    const whereSql = conds.join(' AND ');
    const countRes = await executeQuery(`SELECT COUNT(*) AS Total FROM dbo.Reservoirs WHERE ${whereSql}`, params);
    const rowsRes = await executeQuery(
      `SELECT * FROM dbo.Reservoirs WHERE ${whereSql} ORDER BY ReservoirCode OFFSET @Offset ROWS FETCH NEXT @Limit ROWS ONLY`,
      params
    );
    res.json(paginatedResponse(rowsRes.recordset, countRes.recordset[0].Total, page, limit));
  } catch (err) {
    next(err);
  }
}

async function createReservoir(req, res, next) {
  try {
    const b = req.body;
    const created = await withTransaction(async (tx, s) => {
      const r = await new s.Request(tx)
        .input('ReservoirCode', s.NVarChar(30), b.reservoirCode)
        .input('ReservoirName', s.NVarChar(120), b.reservoirName)
        .input('CapacityKL', s.Decimal(14, 2), b.capacityKL)
        .input('CurrentWaterLevelCm', s.Decimal(10, 2), b.currentWaterLevelCm ?? 0)
        .input('CurrentVolumeKL', s.Decimal(14, 2), b.currentVolumeKL ?? 0)
        .input('Location', s.NVarChar(150), b.location)
        .input('Status', s.NVarChar(20), b.status ?? 'ACTIVE')
        .query(`
          INSERT INTO dbo.Reservoirs (ReservoirCode, ReservoirName, CapacityKL, CurrentWaterLevelCm, CurrentVolumeKL, Location, Status)
          OUTPUT INSERTED.*
          VALUES (@ReservoirCode, @ReservoirName, @CapacityKL, @CurrentWaterLevelCm, @CurrentVolumeKL, @Location, @Status)
        `);
      await logAudit({ transaction: tx, userId: req.user.userId, username: req.user.username, action: 'CREATE', module: 'Reservoirs', recordId: r.recordset[0].ReservoirId, newValue: r.recordset[0], ipAddress: req.clientIp });
      return r.recordset[0];
    });
    res.status(201).json({ success: true, data: created });
  } catch (err) {
    next(err);
  }
}

async function updateReservoir(req, res, next) {
  try {
    const id = parseInt(req.params.id, 10);
    const b = req.body;
    const updated = await withTransaction(async (tx, s) => {
      const oldRes = await new s.Request(tx).input('Id', s.Int, id).query(`SELECT * FROM dbo.Reservoirs WHERE ReservoirId = @Id`);
      if (!oldRes.recordset[0]) throw new ApiError(404, 'Reservoir not found');
      const r = await new s.Request(tx)
        .input('Id', s.Int, id)
        .input('ReservoirCode', s.NVarChar(30), b.reservoirCode)
        .input('ReservoirName', s.NVarChar(120), b.reservoirName)
        .input('CapacityKL', s.Decimal(14, 2), b.capacityKL)
        .input('CurrentWaterLevelCm', s.Decimal(10, 2), b.currentWaterLevelCm ?? oldRes.recordset[0].CurrentWaterLevelCm)
        .input('CurrentVolumeKL', s.Decimal(14, 2), b.currentVolumeKL ?? oldRes.recordset[0].CurrentVolumeKL)
        .input('Location', s.NVarChar(150), b.location)
        .input('Status', s.NVarChar(20), b.status ?? oldRes.recordset[0].Status)
        .query(`
          UPDATE dbo.Reservoirs
          SET ReservoirCode=@ReservoirCode, ReservoirName=@ReservoirName, CapacityKL=@CapacityKL,
              CurrentWaterLevelCm=@CurrentWaterLevelCm, CurrentVolumeKL=@CurrentVolumeKL,
              Location=@Location, Status=@Status, UpdatedAt=SYSUTCDATETIME()
          OUTPUT INSERTED.*
          WHERE ReservoirId = @Id
        `);
      await logAudit({ transaction: tx, userId: req.user.userId, username: req.user.username, action: 'UPDATE', module: 'Reservoirs', recordId: id, previousValue: oldRes.recordset[0], newValue: r.recordset[0], ipAddress: req.clientIp });
      return r.recordset[0];
    });
    res.json({ success: true, data: updated });
  } catch (err) {
    next(err);
  }
}

// ============================================================================
// C. CRYSTALLIZER MASTER
// ============================================================================
async function listCrystallizers(req, res, next) {
  try {
    const { page, limit, offset } = parsePagination(req.query);
    const search = (req.query.search || '').trim();
    const saltpanId = req.query.saltpanId ? parseInt(req.query.saltpanId, 10) : null;
    const scope = getSaltpanScopeFilter(req.user, 'c.SaltpanId');
    const conds = [req.query.includeInactive === 'true' ? '1=1' : 'c.IsActive = 1', scope.clause];
    const params = [
      { name: 'Offset', type: sql.Int, value: offset },
      { name: 'Limit', type: sql.Int, value: limit },
    ];
    if (saltpanId) {
      conds.push('c.SaltpanId = @SaltpanId');
      params.push({ name: 'SaltpanId', type: sql.Int, value: saltpanId });
    }
    if (search) {
      conds.push('(c.CrystallizerCode LIKE @Search OR c.Name LIKE @Search OR s.PanNumber LIKE @Search)');
      params.push({ name: 'Search', type: sql.NVarChar(150), value: `%${search}%` });
    }
    const whereSql = conds.join(' AND ');
    const countRes = await executeQuery(`SELECT COUNT(*) AS Total FROM dbo.Crystallizers c INNER JOIN dbo.Saltpans s ON s.SaltpanId = c.SaltpanId WHERE ${whereSql}`, params);
    const rowsRes = await executeQuery(
      `SELECT c.*, s.PanNumber, s.PanName
       FROM dbo.Crystallizers c
       INNER JOIN dbo.Saltpans s ON s.SaltpanId = c.SaltpanId
       WHERE ${whereSql}
       ORDER BY c.CrystallizerCode
       OFFSET @Offset ROWS FETCH NEXT @Limit ROWS ONLY`,
      params
    );
    res.json(paginatedResponse(rowsRes.recordset, countRes.recordset[0].Total, page, limit));
  } catch (err) {
    next(err);
  }
}

async function createCrystallizer(req, res, next) {
  try {
    const b = req.body;
    const { acres, hectares } = resolveAreaPair(b.areaAcres, b.areaHectares);
    const created = await withTransaction(async (tx, s) => {
      const r = await new s.Request(tx)
        .input('CrystallizerCode', s.NVarChar(30), b.crystallizerCode)
        .input('SaltpanId', s.Int, b.saltpanId)
        .input('Name', s.NVarChar(120), b.name)
        .input('AreaAcres', s.Decimal(12, 4), acres)
        .input('AreaHectares', s.Decimal(12, 4), hectares)
        .input('CapacityMT', s.Decimal(14, 2), b.capacityMT)
        .input('Status', s.NVarChar(20), b.status ?? 'ACTIVE')
        .query(`
          INSERT INTO dbo.Crystallizers (CrystallizerCode, SaltpanId, Name, AreaAcres, AreaHectares, CapacityMT, Status)
          OUTPUT INSERTED.*
          VALUES (@CrystallizerCode, @SaltpanId, @Name, @AreaAcres, @AreaHectares, @CapacityMT, @Status)
        `);
      await logAudit({ transaction: tx, userId: req.user.userId, username: req.user.username, action: 'CREATE', module: 'Crystallizers', recordId: r.recordset[0].CrystallizerId, newValue: r.recordset[0], ipAddress: req.clientIp });
      return r.recordset[0];
    });
    res.status(201).json({ success: true, data: created });
  } catch (err) {
    next(err);
  }
}

async function updateCrystallizer(req, res, next) {
  try {
    const id = parseInt(req.params.id, 10);
    const b = req.body;
    const { acres, hectares } = resolveAreaPair(b.areaAcres, b.areaHectares);
    const updated = await withTransaction(async (tx, s) => {
      const oldRes = await new s.Request(tx).input('Id', s.Int, id).query(`SELECT * FROM dbo.Crystallizers WHERE CrystallizerId = @Id`);
      if (!oldRes.recordset[0]) throw new ApiError(404, 'Crystallizer not found');
      const r = await new s.Request(tx)
        .input('Id', s.Int, id)
        .input('CrystallizerCode', s.NVarChar(30), b.crystallizerCode)
        .input('SaltpanId', s.Int, b.saltpanId)
        .input('Name', s.NVarChar(120), b.name)
        .input('AreaAcres', s.Decimal(12, 4), acres)
        .input('AreaHectares', s.Decimal(12, 4), hectares)
        .input('CapacityMT', s.Decimal(14, 2), b.capacityMT)
        .input('Status', s.NVarChar(20), b.status ?? oldRes.recordset[0].Status)
        .query(`
          UPDATE dbo.Crystallizers
          SET CrystallizerCode=@CrystallizerCode, SaltpanId=@SaltpanId, Name=@Name, AreaAcres=@AreaAcres,
              AreaHectares=@AreaHectares, CapacityMT=@CapacityMT, Status=@Status, UpdatedAt=SYSUTCDATETIME()
          OUTPUT INSERTED.*
          WHERE CrystallizerId = @Id
        `);
      await logAudit({ transaction: tx, userId: req.user.userId, username: req.user.username, action: 'UPDATE', module: 'Crystallizers', recordId: id, previousValue: oldRes.recordset[0], newValue: r.recordset[0], ipAddress: req.clientIp });
      return r.recordset[0];
    });
    res.json({ success: true, data: updated });
  } catch (err) {
    next(err);
  }
}

// ============================================================================
// D. EMPLOYEE MASTER
// ============================================================================
async function listEmployees(req, res, next) {
  try {
    const { page, limit, offset } = parsePagination(req.query);
    const search = (req.query.search || '').trim();
    const employmentType = (req.query.employmentType || '').trim();
    const location = (req.query.location || '').trim();
    const conds = [req.query.includeInactive === 'true' ? '1=1' : 'e.IsActive = 1'];
    const params = [
      { name: 'Offset', type: sql.Int, value: offset },
      { name: 'Limit', type: sql.Int, value: limit },
    ];
    if (search) {
      conds.push('(e.EmployeeCode LIKE @Search OR e.Name LIKE @Search OR e.Department LIKE @Search OR e.Designation LIKE @Search OR e.Location LIKE @Search)');
      params.push({ name: 'Search', type: sql.NVarChar(150), value: `%${search}%` });
    }
    if (employmentType) {
      conds.push('e.EmploymentType = @EmploymentType');
      params.push({ name: 'EmploymentType', type: sql.NVarChar(30), value: employmentType });
    }
    if (location) {
      conds.push('e.Location = @Location');
      params.push({ name: 'Location', type: sql.NVarChar(150), value: location });
    }
    // Supervisors automatically see area-wise employees matching their assigned saltpans/locations
    if (req.user?.role === 'SUPERVISOR') {
      const assignedIds = (req.user.assignedSaltpanIds || []).map(Number).filter(Boolean);
      if (assignedIds.length > 0) {
        const idList = assignedIds.join(',');
        conds.push(`(
          e.SaltpanId IN (${idList})
          OR e.Location IN (SELECT DISTINCT Location FROM dbo.Saltpans WHERE SaltpanId IN (${idList}))
          OR (e.Location IS NULL AND e.SaltpanId IS NULL)
        )`);
      }
    }
    const whereSql = conds.join(' AND ');
    const countRes = await executeQuery(
      `SELECT COUNT(*) AS Total FROM dbo.Employees e WHERE ${whereSql}`,
      params
    );
    const rowsRes = await executeQuery(
      `SELECT e.*, s.PanNumber, s.PanName, COALESCE(e.Location, s.Location) AS AreaLocation
       FROM dbo.Employees e
       LEFT JOIN dbo.Saltpans s ON s.SaltpanId = e.SaltpanId
       WHERE ${whereSql}
       ORDER BY COALESCE(e.Location, s.Location), e.EmployeeCode
       OFFSET @Offset ROWS FETCH NEXT @Limit ROWS ONLY`,
      params
    );
    res.json(paginatedResponse(rowsRes.recordset, countRes.recordset[0].Total, page, limit));
  } catch (err) {
    next(err);
  }
}

async function createEmployee(req, res, next) {
  try {
    const b = req.body;
    const created = await withTransaction(async (tx, s) => {
      const dupEmp = await new s.Request(tx)
        .input('EmployeeCode', s.NVarChar(30), b.employeeCode)
        .query(`SELECT TOP 1 EmployeeId FROM dbo.Employees WHERE LOWER(LTRIM(RTRIM(EmployeeCode))) = LOWER(LTRIM(RTRIM(@EmployeeCode))) AND IsActive = 1`);
      if (dupEmp.recordset[0]) {
        throw new ApiError(409, `Duplicate entry blocked: Employee code "${b.employeeCode}" already exists`);
      }

      const r = await new s.Request(tx)
        .input('EmployeeCode', s.NVarChar(30), b.employeeCode)
        .input('Name', s.NVarChar(120), b.name)
        .input('Department', s.NVarChar(80), b.department)
        .input('Designation', s.NVarChar(80), b.designation)
        .input('EmploymentType', s.NVarChar(30), b.employmentType)
        .input('ContactNumber', s.NVarChar(20), b.contactNumber || null)
        .input('Location', s.NVarChar(150), b.location || null)
        .input('SaltpanId', s.Int, b.saltpanId ? Number(b.saltpanId) : null)
        .input('WageRate', s.Decimal(12, 2), b.wageRate)
        .input('JoiningDate', s.Date, b.joiningDate)
        .input('Status', s.NVarChar(20), b.status ?? 'ACTIVE')
        .query(`
          INSERT INTO dbo.Employees (EmployeeCode, Name, Department, Designation, EmploymentType, ContactNumber, Location, SaltpanId, WageRate, JoiningDate, Status)
          OUTPUT INSERTED.*
          VALUES (@EmployeeCode, @Name, @Department, @Designation, @EmploymentType, @ContactNumber, @Location, @SaltpanId, @WageRate, @JoiningDate, @Status)
        `);
      await logAudit({ transaction: tx, userId: req.user.userId, username: req.user.username, action: 'CREATE', module: 'Employees', recordId: r.recordset[0].EmployeeId, newValue: r.recordset[0], ipAddress: req.clientIp });
      return r.recordset[0];
    });
    res.status(201).json({ success: true, data: created });
  } catch (err) {
    next(err);
  }
}

async function updateEmployee(req, res, next) {
  try {
    const id = parseInt(req.params.id, 10);
    const b = req.body;
    const updated = await withTransaction(async (tx, s) => {
      const oldRes = await new s.Request(tx).input('Id', s.Int, id).query(`SELECT * FROM dbo.Employees WHERE EmployeeId = @Id`);
      if (!oldRes.recordset[0]) throw new ApiError(404, 'Employee not found');
      const r = await new s.Request(tx)
        .input('Id', s.Int, id)
        .input('EmployeeCode', s.NVarChar(30), b.employeeCode)
        .input('Name', s.NVarChar(120), b.name)
        .input('Department', s.NVarChar(80), b.department)
        .input('Designation', s.NVarChar(80), b.designation)
        .input('EmploymentType', s.NVarChar(30), b.employmentType)
        .input('ContactNumber', s.NVarChar(20), b.contactNumber || null)
        .input('Location', s.NVarChar(150), b.location !== undefined ? (b.location || null) : oldRes.recordset[0].Location)
        .input('SaltpanId', s.Int, b.saltpanId !== undefined ? (b.saltpanId ? Number(b.saltpanId) : null) : oldRes.recordset[0].SaltpanId)
        .input('WageRate', s.Decimal(12, 2), b.wageRate)
        .input('JoiningDate', s.Date, b.joiningDate)
        .input('Status', s.NVarChar(20), b.status ?? oldRes.recordset[0].Status)
        .query(`
          UPDATE dbo.Employees
          SET EmployeeCode=@EmployeeCode, Name=@Name, Department=@Department, Designation=@Designation,
              EmploymentType=@EmploymentType, ContactNumber=@ContactNumber, Location=@Location, SaltpanId=@SaltpanId,
              WageRate=@WageRate, JoiningDate=@JoiningDate, Status=@Status, UpdatedAt=SYSUTCDATETIME()
          OUTPUT INSERTED.*
          WHERE EmployeeId = @Id
        `);
      await logAudit({ transaction: tx, userId: req.user.userId, username: req.user.username, action: 'UPDATE', module: 'Employees', recordId: id, previousValue: oldRes.recordset[0], newValue: r.recordset[0], ipAddress: req.clientIp });
      return r.recordset[0];
    });
    res.json({ success: true, data: updated });
  } catch (err) {
    next(err);
  }
}

// ============================================================================
// E. EQUIPMENT MASTER
// ============================================================================
async function listEquipment(req, res, next) {
  try {
    const { page, limit, offset } = parsePagination(req.query);
    const search = (req.query.search || '').trim();
    const equipmentType = (req.query.equipmentType || '').trim();
    const status = (req.query.status || '').trim();
    const conds = [req.query.includeInactive === 'true' ? '1=1' : 'e.IsActive = 1'];
    const params = [
      { name: 'Offset', type: sql.Int, value: offset },
      { name: 'Limit', type: sql.Int, value: limit },
    ];
    if (search) {
      conds.push('(e.EquipmentCode LIKE @Search OR e.EquipmentName LIKE @Search OR e.Location LIKE @Search)');
      params.push({ name: 'Search', type: sql.NVarChar(150), value: `%${search}%` });
    }
    if (equipmentType) {
      conds.push('e.EquipmentType = @EquipmentType');
      params.push({ name: 'EquipmentType', type: sql.NVarChar(30), value: equipmentType });
    }
    if (status) {
      conds.push('e.Status = @Status');
      params.push({ name: 'Status', type: sql.NVarChar(30), value: status });
    }
    const whereSql = conds.join(' AND ');
    const countRes = await executeQuery(`SELECT COUNT(*) AS Total FROM dbo.Equipment e WHERE ${whereSql}`, params);
    const rowsRes = await executeQuery(
      `SELECT e.*, s.PanNumber, s.PanName, r.ReservoirName, m.MachineId, m.TotalCount
       FROM dbo.Equipment e
       LEFT JOIN dbo.Saltpans s ON s.SaltpanId = e.SaltpanId
       LEFT JOIN dbo.Reservoirs r ON r.ReservoirId = e.ReservoirId
       LEFT JOIN dbo.Machines m ON m.MachineCode = e.EquipmentCode AND m.IsActive = 1
       WHERE ${whereSql}
       ORDER BY e.EquipmentCode
       OFFSET @Offset ROWS FETCH NEXT @Limit ROWS ONLY`,
      params
    );
    res.json(paginatedResponse(rowsRes.recordset, countRes.recordset[0].Total, page, limit));
  } catch (err) {
    next(err);
  }
}

async function createEquipment(req, res, next) {
  try {
    const b = req.body;
    const created = await withTransaction(async (tx, s) => {
      const r = await new s.Request(tx)
        .input('EquipmentCode', s.NVarChar(30), b.equipmentCode)
        .input('EquipmentType', s.NVarChar(30), b.equipmentType)
        .input('EquipmentName', s.NVarChar(120), b.equipmentName)
        .input('SaltpanId', s.Int, b.saltpanId || null)
        .input('ReservoirId', s.Int, b.reservoirId || null)
        .input('Location', s.NVarChar(150), b.location)
        .input('InstallationDate', s.Date, b.installationDate || null)
        .input('Status', s.NVarChar(30), b.status ?? 'WORKING')
        .query(`
          INSERT INTO dbo.Equipment (EquipmentCode, EquipmentType, EquipmentName, SaltpanId, ReservoirId, Location, InstallationDate, Status)
          OUTPUT INSERTED.*
          VALUES (@EquipmentCode, @EquipmentType, @EquipmentName, @SaltpanId, @ReservoirId, @Location, @InstallationDate, @Status)
        `);
      await logAudit({ transaction: tx, userId: req.user.userId, username: req.user.username, action: 'CREATE', module: 'Equipment', recordId: r.recordset[0].EquipmentId, newValue: r.recordset[0], ipAddress: req.clientIp });
      return r.recordset[0];
    });
    res.status(201).json({ success: true, data: created });
  } catch (err) {
    next(err);
  }
}

async function updateEquipment(req, res, next) {
  try {
    const id = parseInt(req.params.id, 10);
    const b = req.body;
    const updated = await withTransaction(async (tx, s) => {
      const oldRes = await new s.Request(tx).input('Id', s.Int, id).query(`SELECT * FROM dbo.Equipment WHERE EquipmentId = @Id`);
      if (!oldRes.recordset[0]) throw new ApiError(404, 'Equipment not found');
      const r = await new s.Request(tx)
        .input('Id', s.Int, id)
        .input('EquipmentCode', s.NVarChar(30), b.equipmentCode)
        .input('EquipmentType', s.NVarChar(30), b.equipmentType)
        .input('EquipmentName', s.NVarChar(120), b.equipmentName)
        .input('SaltpanId', s.Int, b.saltpanId || null)
        .input('ReservoirId', s.Int, b.reservoirId || null)
        .input('Location', s.NVarChar(150), b.location)
        .input('InstallationDate', s.Date, b.installationDate || null)
        .input('Status', s.NVarChar(30), b.status ?? oldRes.recordset[0].Status)
        .query(`
          UPDATE dbo.Equipment
          SET EquipmentCode=@EquipmentCode, EquipmentType=@EquipmentType, EquipmentName=@EquipmentName,
              SaltpanId=@SaltpanId, ReservoirId=@ReservoirId, Location=@Location,
              InstallationDate=@InstallationDate, Status=@Status, UpdatedAt=SYSUTCDATETIME()
          OUTPUT INSERTED.*
          WHERE EquipmentId = @Id
        `);
      await logAudit({ transaction: tx, userId: req.user.userId, username: req.user.username, action: 'UPDATE', module: 'Equipment', recordId: id, previousValue: oldRes.recordset[0], newValue: r.recordset[0], ipAddress: req.clientIp });
      return r.recordset[0];
    });
    res.json({ success: true, data: updated });
  } catch (err) {
    next(err);
  }
}

// ============================================================================
// F. PRODUCT MASTER
// ============================================================================
async function listProducts(req, res, next) {
  try {
    const { page, limit, offset } = parsePagination(req.query);
    const conds = [req.query.includeInactive === 'true' ? '1=1' : 'IsActive = 1'];
    const params = [
      { name: 'Offset', type: sql.Int, value: offset },
      { name: 'Limit', type: sql.Int, value: limit },
    ];
    if (req.query.category) {
      conds.push('Category = @Category');
      params.push({ name: 'Category', type: sql.NVarChar(40), value: req.query.category });
    }
    const whereSql = conds.join(' AND ');
    const countRes = await executeQuery(`SELECT COUNT(*) AS Total FROM dbo.Products WHERE ${whereSql}`, params);
    const rowsRes = await executeQuery(
      `SELECT * FROM dbo.Products WHERE ${whereSql} ORDER BY ProductId OFFSET @Offset ROWS FETCH NEXT @Limit ROWS ONLY`,
      params
    );
    res.json(paginatedResponse(rowsRes.recordset, countRes.recordset[0].Total, page, limit));
  } catch (err) {
    next(err);
  }
}

async function createProduct(req, res, next) {
  try {
    const b = req.body;
    const created = await withTransaction(async (tx, s) => {
      const r = await new s.Request(tx)
        .input('ProductCode', s.NVarChar(30), b.productCode)
        .input('ProductName', s.NVarChar(100), b.productName)
        .input('Unit', s.NVarChar(20), b.unit)
        .input('Category', s.NVarChar(40), b.category)
        .input('StockTrackingEnabled', s.Bit, b.stockTrackingEnabled ? 1 : 0)
        .input('ReorderLevelMT', s.Decimal(12, 2), b.reorderLevelMT ?? 50)
        .input('Status', s.NVarChar(20), b.status ?? 'ACTIVE')
        .query(`
          INSERT INTO dbo.Products (ProductCode, ProductName, Unit, Category, StockTrackingEnabled, ReorderLevelMT, Status)
          OUTPUT INSERTED.*
          VALUES (@ProductCode, @ProductName, @Unit, @Category, @StockTrackingEnabled, @ReorderLevelMT, @Status)
        `);
      const prod = r.recordset[0];
      if (prod.StockTrackingEnabled) {
        await new s.Request(tx)
          .input('ProductId', s.Int, prod.ProductId)
          .input('UpdatedBy', s.Int, req.user.userId)
          .query(`INSERT INTO dbo.StockRegister (ProductId, SaltpanId, UpdatedBy) VALUES (@ProductId, NULL, @UpdatedBy)`);
      }
      await logAudit({ transaction: tx, userId: req.user.userId, username: req.user.username, action: 'CREATE', module: 'Products', recordId: prod.ProductId, newValue: prod, ipAddress: req.clientIp });
      return prod;
    });
    res.status(201).json({ success: true, data: created });
  } catch (err) {
    next(err);
  }
}

async function updateProduct(req, res, next) {
  try {
    const id = parseInt(req.params.id, 10);
    const b = req.body;
    const updated = await withTransaction(async (tx, s) => {
      const oldRes = await new s.Request(tx).input('Id', s.Int, id).query(`SELECT * FROM dbo.Products WHERE ProductId = @Id`);
      if (!oldRes.recordset[0]) throw new ApiError(404, 'Product not found');
      const r = await new s.Request(tx)
        .input('Id', s.Int, id)
        .input('ProductCode', s.NVarChar(30), b.productCode)
        .input('ProductName', s.NVarChar(100), b.productName)
        .input('Unit', s.NVarChar(20), b.unit)
        .input('Category', s.NVarChar(40), b.category)
        .input('StockTrackingEnabled', s.Bit, b.stockTrackingEnabled ? 1 : 0)
        .input('ReorderLevelMT', s.Decimal(12, 2), b.reorderLevelMT ?? 50)
        .input('Status', s.NVarChar(20), b.status ?? oldRes.recordset[0].Status)
        .query(`
          UPDATE dbo.Products
          SET ProductCode=@ProductCode, ProductName=@ProductName, Unit=@Unit, Category=@Category,
              StockTrackingEnabled=@StockTrackingEnabled, ReorderLevelMT=@ReorderLevelMT,
              Status=@Status, UpdatedAt=SYSUTCDATETIME()
          OUTPUT INSERTED.*
          WHERE ProductId = @Id
        `);
      await logAudit({ transaction: tx, userId: req.user.userId, username: req.user.username, action: 'UPDATE', module: 'Products', recordId: id, previousValue: oldRes.recordset[0], newValue: r.recordset[0], ipAddress: req.clientIp });
      return r.recordset[0];
    });
    res.json({ success: true, data: updated });
  } catch (err) {
    next(err);
  }
}

// ============================================================================
// G. CUSTOMERS & VEHICLES
// ============================================================================
async function listCustomers(req, res, next) {
  try {
    const { page, limit, offset } = parsePagination(req.query);
    const search = (req.query.search || '').trim();
    const conds = [req.query.includeInactive === 'true' ? '1=1' : 'IsActive = 1'];
    const params = [
      { name: 'Offset', type: sql.Int, value: offset },
      { name: 'Limit', type: sql.Int, value: limit },
    ];
    if (search) {
      conds.push('(CustomerCode LIKE @Search OR CustomerName LIKE @Search OR Location LIKE @Search)');
      params.push({ name: 'Search', type: sql.NVarChar(150), value: `%${search}%` });
    }
    const whereSql = conds.join(' AND ');
    const countRes = await executeQuery(`SELECT COUNT(*) AS Total FROM dbo.Customers WHERE ${whereSql}`, params);
    const rowsRes = await executeQuery(
      `SELECT * FROM dbo.Customers WHERE ${whereSql} ORDER BY CustomerCode OFFSET @Offset ROWS FETCH NEXT @Limit ROWS ONLY`,
      params
    );
    res.json(paginatedResponse(rowsRes.recordset, countRes.recordset[0].Total, page, limit));
  } catch (err) {
    next(err);
  }
}

async function createCustomer(req, res, next) {
  try {
    const b = req.body;
    const created = await withTransaction(async (tx, s) => {
      const dupCust = await new s.Request(tx)
        .input('CustomerCode', s.NVarChar(30), b.customerCode)
        .input('CustomerName', s.NVarChar(150), b.customerName)
        .query(`SELECT TOP 1 CustomerId FROM dbo.Customers WHERE IsActive = 1 AND (LOWER(LTRIM(RTRIM(CustomerCode))) = LOWER(LTRIM(RTRIM(@CustomerCode))) OR LOWER(LTRIM(RTRIM(CustomerName))) = LOWER(LTRIM(RTRIM(@CustomerName))))`);
      if (dupCust.recordset[0]) {
        throw new ApiError(409, `Duplicate entry blocked: Customer "${b.customerName}" (${b.customerCode}) already exists`);
      }

      const r = await new s.Request(tx)
        .input('CustomerCode', s.NVarChar(30), b.customerCode)
        .input('CustomerName', s.NVarChar(150), b.customerName)
        .input('ContactPerson', s.NVarChar(100), b.contactPerson || null)
        .input('Phone', s.NVarChar(25), b.phone || null)
        .input('Address', s.NVarChar(300), b.address || null)
        .input('Location', s.NVarChar(120), b.location)
        .input('Status', s.NVarChar(20), b.status ?? 'ACTIVE')
        .query(`
          INSERT INTO dbo.Customers (CustomerCode, CustomerName, ContactPerson, Phone, Address, Location, Status)
          OUTPUT INSERTED.*
          VALUES (@CustomerCode, @CustomerName, @ContactPerson, @Phone, @Address, @Location, @Status)
        `);
      await logAudit({ transaction: tx, userId: req.user.userId, username: req.user.username, action: 'CREATE', module: 'Customers', recordId: r.recordset[0].CustomerId, newValue: r.recordset[0], ipAddress: req.clientIp });
      return r.recordset[0];
    });
    res.status(201).json({ success: true, data: created });
  } catch (err) {
    next(err);
  }
}

async function updateCustomer(req, res, next) {
  try {
    const id = parseInt(req.params.id, 10);
    const b = req.body;
    const updated = await withTransaction(async (tx, s) => {
      const oldRes = await new s.Request(tx).input('Id', s.Int, id).query(`SELECT * FROM dbo.Customers WHERE CustomerId = @Id`);
      if (!oldRes.recordset[0]) throw new ApiError(404, 'Customer not found');
      const r = await new s.Request(tx)
        .input('Id', s.Int, id)
        .input('CustomerCode', s.NVarChar(30), b.customerCode)
        .input('CustomerName', s.NVarChar(150), b.customerName)
        .input('ContactPerson', s.NVarChar(100), b.contactPerson || null)
        .input('Phone', s.NVarChar(25), b.phone || null)
        .input('Address', s.NVarChar(300), b.address || null)
        .input('Location', s.NVarChar(120), b.location)
        .input('Status', s.NVarChar(20), b.status ?? oldRes.recordset[0].Status)
        .query(`
          UPDATE dbo.Customers
          SET CustomerCode=@CustomerCode, CustomerName=@CustomerName, ContactPerson=@ContactPerson,
              Phone=@Phone, Address=@Address, Location=@Location, Status=@Status, UpdatedAt=SYSUTCDATETIME()
          OUTPUT INSERTED.*
          WHERE CustomerId = @Id
        `);
      await logAudit({ transaction: tx, userId: req.user.userId, username: req.user.username, action: 'UPDATE', module: 'Customers', recordId: id, previousValue: oldRes.recordset[0], newValue: r.recordset[0], ipAddress: req.clientIp });
      return r.recordset[0];
    });
    res.json({ success: true, data: updated });
  } catch (err) {
    next(err);
  }
}

async function listVehicles(req, res, next) {
  try {
    const { page, limit, offset } = parsePagination(req.query);
    const search = (req.query.search || '').trim();
    const conds = [req.query.includeInactive === 'true' ? '1=1' : 'IsActive = 1'];
    const params = [
      { name: 'Offset', type: sql.Int, value: offset },
      { name: 'Limit', type: sql.Int, value: limit },
    ];
    if (search) {
      conds.push('(VehicleNumber LIKE @Search OR DriverName LIKE @Search OR TransporterName LIKE @Search)');
      params.push({ name: 'Search', type: sql.NVarChar(150), value: `%${search}%` });
    }
    const whereSql = conds.join(' AND ');
    const countRes = await executeQuery(`SELECT COUNT(*) AS Total FROM dbo.Vehicles WHERE ${whereSql}`, params);
    const rowsRes = await executeQuery(
      `SELECT * FROM dbo.Vehicles WHERE ${whereSql} ORDER BY VehicleNumber OFFSET @Offset ROWS FETCH NEXT @Limit ROWS ONLY`,
      params
    );
    res.json(paginatedResponse(rowsRes.recordset, countRes.recordset[0].Total, page, limit));
  } catch (err) {
    next(err);
  }
}

async function createVehicle(req, res, next) {
  try {
    const b = req.body;
    const created = await withTransaction(async (tx, s) => {
      const dupVeh = await new s.Request(tx)
        .input('VehicleNumber', s.NVarChar(30), b.vehicleNumber)
        .query(`SELECT TOP 1 VehicleId FROM dbo.Vehicles WHERE IsActive = 1 AND LOWER(LTRIM(RTRIM(VehicleNumber))) = LOWER(LTRIM(RTRIM(@VehicleNumber)))`);
      if (dupVeh.recordset[0]) {
        throw new ApiError(409, `Duplicate entry blocked: Vehicle "${b.vehicleNumber}" already exists`);
      }

      const r = await new s.Request(tx)
        .input('VehicleNumber', s.NVarChar(30), b.vehicleNumber)
        .input('VehicleType', s.NVarChar(50), b.vehicleType)
        .input('DriverName', s.NVarChar(100), b.driverName || null)
        .input('DriverPhone', s.NVarChar(25), b.driverPhone || null)
        .input('CapacityMT', s.Decimal(10, 2), b.capacityMT)
        .input('TransporterName', s.NVarChar(120), b.transporterName || null)
        .input('Status', s.NVarChar(20), b.status ?? 'ACTIVE')
        .query(`
          INSERT INTO dbo.Vehicles (VehicleNumber, VehicleType, DriverName, DriverPhone, CapacityMT, TransporterName, Status)
          OUTPUT INSERTED.*
          VALUES (@VehicleNumber, @VehicleType, @DriverName, @DriverPhone, @CapacityMT, @TransporterName, @Status)
        `);
      await logAudit({ transaction: tx, userId: req.user.userId, username: req.user.username, action: 'CREATE', module: 'Vehicles', recordId: r.recordset[0].VehicleId, newValue: r.recordset[0], ipAddress: req.clientIp });
      return r.recordset[0];
    });
    res.status(201).json({ success: true, data: created });
  } catch (err) {
    next(err);
  }
}

async function updateVehicle(req, res, next) {
  try {
    const id = parseInt(req.params.id, 10);
    const b = req.body;
    const updated = await withTransaction(async (tx, s) => {
      const oldRes = await new s.Request(tx).input('Id', s.Int, id).query(`SELECT * FROM dbo.Vehicles WHERE VehicleId = @Id`);
      if (!oldRes.recordset[0]) throw new ApiError(404, 'Vehicle not found');
      const r = await new s.Request(tx)
        .input('Id', s.Int, id)
        .input('VehicleNumber', s.NVarChar(30), b.vehicleNumber)
        .input('VehicleType', s.NVarChar(50), b.vehicleType)
        .input('DriverName', s.NVarChar(100), b.driverName || null)
        .input('DriverPhone', s.NVarChar(25), b.driverPhone || null)
        .input('CapacityMT', s.Decimal(10, 2), b.capacityMT)
        .input('TransporterName', s.NVarChar(120), b.transporterName || null)
        .input('Status', s.NVarChar(20), b.status ?? oldRes.recordset[0].Status)
        .query(`
          UPDATE dbo.Vehicles
          SET VehicleNumber=@VehicleNumber, VehicleType=@VehicleType, DriverName=@DriverName, DriverPhone=@DriverPhone,
              CapacityMT=@CapacityMT, TransporterName=@TransporterName, Status=@Status, UpdatedAt=SYSUTCDATETIME()
          OUTPUT INSERTED.*
          WHERE VehicleId = @Id
        `);
      await logAudit({ transaction: tx, userId: req.user.userId, username: req.user.username, action: 'UPDATE', module: 'Vehicles', recordId: id, previousValue: oldRes.recordset[0], newValue: r.recordset[0], ipAddress: req.clientIp });
      return r.recordset[0];
    });
    res.json({ success: true, data: updated });
  } catch (err) {
    next(err);
  }
}

// ============================================================================
// H. SYSTEM / REPORT SETTINGS
// ============================================================================
async function getSettings(req, res, next) {
  try {
    const r = await executeQuery(`SELECT * FROM dbo.ReportSettings ORDER BY SettingGroup, SettingKey`);
    res.json({ success: true, data: r.recordset });
  } catch (err) {
    next(err);
  }
}

async function updateSettings(req, res, next) {
  try {
    const { settings } = req.body;
    await withTransaction(async (tx, s) => {
      for (const item of settings) {
        const prevRes = await new s.Request(tx)
          .input('SettingKey', s.NVarChar(80), item.settingKey)
          .query(`SELECT SettingValue FROM dbo.ReportSettings WHERE SettingKey = @SettingKey`);
        const prevVal = prevRes.recordset[0]?.SettingValue ?? null;

        await new s.Request(tx)
          .input('SettingKey', s.NVarChar(80), item.settingKey)
          .input('SettingValue', s.NVarChar(500), item.settingValue)
          .input('UpdatedBy', s.Int, req.user.userId)
          .query(`
            MERGE dbo.ReportSettings AS tgt
            USING (SELECT @SettingKey AS SettingKey) AS src
            ON tgt.SettingKey = src.SettingKey
            WHEN MATCHED THEN UPDATE SET SettingValue = @SettingValue, UpdatedBy = @UpdatedBy, UpdatedAt = SYSUTCDATETIME()
            WHEN NOT MATCHED THEN INSERT (SettingKey, SettingValue, UpdatedBy) VALUES (@SettingKey, @SettingValue, @UpdatedBy);
          `);

        await logAudit({
          transaction: tx,
          userId: req.user.userId,
          username: req.user.username,
          action: 'UPDATE',
          module: 'ReportSettings',
          recordId: item.settingKey,
          previousValue: prevVal,
          newValue: item.settingValue,
          ipAddress: req.clientIp,
        });
      }
    });
    res.json({ success: true, message: 'Settings updated successfully' });
  } catch (err) {
    next(err);
  }
}

async function deleteEmployee(req, res, next) {
  try {
    const employeeId = Number(req.params.id);
    if (!Number.isInteger(employeeId) || employeeId <= 0) {
      throw new ApiError(400, 'Invalid EmployeeId');
    }
    const existingRes = await executeQuery(
      `SELECT * FROM dbo.Employees WHERE EmployeeId = @EmployeeId AND IsActive = 1`,
      [{ name: 'EmployeeId', type: sql.Int, value: employeeId }]
    );
    const existing = existingRes.recordset[0];
    if (!existing) throw new ApiError(404, 'Employee not found');

    await executeQuery(
      `UPDATE dbo.Employees SET IsActive = 0, UpdatedAt = SYSUTCDATETIME() WHERE EmployeeId = @EmployeeId`,
      [{ name: 'EmployeeId', type: sql.Int, value: employeeId }]
    );
    await logAudit({
      userId: req.user.userId,
      username: req.user.username,
      action: 'DELETE',
      module: 'Employees',
      recordId: employeeId,
      oldValue: existing,
      ipAddress: req.clientIp,
    });
    res.json({ success: true, message: `Employee ${existing.EmployeeCode} deleted`, data: { EmployeeId: employeeId } });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  listSaltpans, getSaltpan, createSaltpan, updateSaltpan,
  toggleSaltpanStatus: createStatusToggleHandler('Saltpans', 'SaltpanId', 'Saltpans'),
  listReservoirs, createReservoir, updateReservoir,
  toggleReservoirStatus: createStatusToggleHandler('Reservoirs', 'ReservoirId', 'Reservoirs'),
  listCrystallizers, createCrystallizer, updateCrystallizer,
  toggleCrystallizerStatus: createStatusToggleHandler('Crystallizers', 'CrystallizerId', 'Crystallizers'),
  listEmployees, createEmployee, updateEmployee, deleteEmployee,
  toggleEmployeeStatus: createStatusToggleHandler('Employees', 'EmployeeId', 'Employees'),
  listEquipment, createEquipment, updateEquipment,
  toggleEquipmentStatus: createStatusToggleHandler('Equipment', 'EquipmentId', 'Equipment'),
  listProducts, createProduct, updateProduct,
  toggleProductStatus: createStatusToggleHandler('Products', 'ProductId', 'Products'),
  listCustomers, createCustomer, updateCustomer,
  toggleCustomerStatus: createStatusToggleHandler('Customers', 'CustomerId', 'Customers'),
  listVehicles, createVehicle, updateVehicle,
  toggleVehicleStatus: createStatusToggleHandler('Vehicles', 'VehicleId', 'Vehicles'),
  getSettings, updateSettings,
};
