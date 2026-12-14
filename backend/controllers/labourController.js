const { executeQuery, withTransaction, sql } = require('../config/db');
const ApiError = require('../utils/apiError');
const { logAudit } = require('../utils/auditLogger');
const { parsePagination, paginatedResponse } = require('../utils/queryPagination');
const { getSaltpanScopeFilter, hasSaltpanAccess } = require('../middleware/rbac');
const { calculateWage } = require('../utils/calculations');

async function listAttendance(req, res, next) {
  try {
    const { page, limit, offset } = parsePagination(req.query);
    const scope = getSaltpanScopeFilter(req.user, 'la.SaltpanId');
    const conds = [scope.clause];
    const params = [
      { name: 'Offset', type: sql.Int, value: offset },
      { name: 'Limit', type: sql.Int, value: limit },
    ];
    if (req.query.saltpanId) {
      conds.push('la.SaltpanId = @SaltpanId');
      params.push({ name: 'SaltpanId', type: sql.Int, value: parseInt(req.query.saltpanId, 10) });
    }
    if (req.query.date) {
      conds.push('la.AttendanceDate = @Date');
      params.push({ name: 'Date', type: sql.Date, value: req.query.date });
    }
    if (req.query.startDate) {
      conds.push('la.AttendanceDate >= @StartDate');
      params.push({ name: 'StartDate', type: sql.Date, value: req.query.startDate });
    }
    if (req.query.endDate) {
      conds.push('la.AttendanceDate <= @EndDate');
      params.push({ name: 'EndDate', type: sql.Date, value: req.query.endDate });
    }
    if (req.query.employmentType) {
      conds.push('e.EmploymentType = @EmploymentType');
      params.push({ name: 'EmploymentType', type: sql.NVarChar(30), value: req.query.employmentType });
    }

    const whereSql = conds.join(' AND ');
    const countRes = await executeQuery(
      `SELECT COUNT(*) AS Total FROM dbo.LabourAttendance la INNER JOIN dbo.Employees e ON e.EmployeeId = la.EmployeeId WHERE ${whereSql}`,
      params
    );
    const rowsRes = await executeQuery(
      `SELECT la.*, e.EmployeeCode, e.Name AS EmployeeName, e.EmploymentType, e.Designation,
              s.PanNumber, s.PanName, u.FullName AS RecordedByName
       FROM dbo.LabourAttendance la
       INNER JOIN dbo.Employees e ON e.EmployeeId = la.EmployeeId
       INNER JOIN dbo.Saltpans s ON s.SaltpanId = la.SaltpanId
       INNER JOIN dbo.Users u ON u.UserId = la.RecordedBy
       WHERE ${whereSql}
       ORDER BY la.AttendanceDate DESC, e.EmployeeCode
       OFFSET @Offset ROWS FETCH NEXT @Limit ROWS ONLY`,
      params
    );
    res.json(paginatedResponse(rowsRes.recordset, countRes.recordset[0].Total, page, limit));
  } catch (err) {
    next(err);
  }
}

async function markAttendance(req, res, next) {
  try {
    const { attendanceDate, saltpanId, shift, records } = req.body;
    if (!hasSaltpanAccess(req.user, saltpanId)) {
      throw new ApiError(403, 'You do not have access to this saltpan');
    }

    const inserted = await withTransaction(async (tx, s) => {
      const settingsRes = await new s.Request(tx)
        .query(`SELECT SettingKey, SettingValue FROM dbo.ReportSettings WHERE SettingKey IN ('ALLOW_HALF_DAY_ATTENDANCE', 'ALLOW_SHIFT_ATTENDANCE')`);
      const cfg = Object.fromEntries(settingsRes.recordset.map((r) => [r.SettingKey, r.SettingValue]));
      const allowHalfDay = cfg.ALLOW_HALF_DAY_ATTENDANCE !== 'false';
      const allowShift = cfg.ALLOW_SHIFT_ATTENDANCE === 'true';

      const results = [];
      for (const rec of records) {
        if (rec.attendanceStatus === 'HALF_DAY' && !allowHalfDay) {
          throw new ApiError(400, 'Half-day attendance is disabled in system settings');
        }

        const empRes = await new s.Request(tx)
          .input('EmployeeId', s.Int, rec.employeeId)
          .query(`SELECT EmployeeId, Name, WageRate FROM dbo.Employees WHERE EmployeeId = @EmployeeId AND IsActive = 1`);
        const emp = empRes.recordset[0];
        if (!emp) throw new ApiError(404, `Employee ID ${rec.employeeId} not found or inactive`);

        // Prevent duplicate attendance for same employee & date unless shift-based attendance is enabled
        if (!allowShift) {
          const dupCheck = await new s.Request(tx)
            .input('Date', s.Date, attendanceDate)
            .input('EmployeeId', s.Int, rec.employeeId)
            .query(`SELECT AttendanceId FROM dbo.LabourAttendance WHERE AttendanceDate = @Date AND EmployeeId = @EmployeeId`);
          if (dupCheck.recordset[0]) {
            throw new ApiError(409, `Attendance already recorded for ${emp.Name} on ${attendanceDate}`);
          }
        }

        const { multiplier, wage } = calculateWage(rec.attendanceStatus, emp.WageRate);
        const ins = await new s.Request(tx)
          .input('AttendanceDate', s.Date, attendanceDate)
          .input('EmployeeId', s.Int, rec.employeeId)
          .input('SaltpanId', s.Int, saltpanId)
          .input('Shift', s.NVarChar(20), shift)
          .input('AttendanceStatus', s.NVarChar(20), rec.attendanceStatus)
          .input('WorkMultiplier', s.Decimal(4, 2), multiplier)
          .input('DailyWageRate', s.Decimal(12, 2), emp.WageRate)
          .input('CalculatedWage', s.Decimal(12, 2), wage)
          .input('WorkDescription', s.NVarChar(300), rec.workDescription || null)
          .input('RecordedBy', s.Int, req.user.userId)
          .input('Remarks', s.NVarChar(300), rec.remarks || null)
          .input('Status', s.NVarChar(30), req.user.role === 'SUPERVISOR' ? 'SUBMITTED' : 'APPROVED')
          .query(`
            INSERT INTO dbo.LabourAttendance
              (AttendanceDate, EmployeeId, SaltpanId, Shift, AttendanceStatus, WorkMultiplier, DailyWageRate, CalculatedWage, WorkDescription, RecordedBy, Remarks, Status)
            OUTPUT INSERTED.*
            VALUES
              (@AttendanceDate, @EmployeeId, @SaltpanId, @Shift, @AttendanceStatus, @WorkMultiplier, @DailyWageRate, @CalculatedWage, @WorkDescription, @RecordedBy, @Remarks, @Status)
          `);
        results.push(ins.recordset[0]);
      }

      await logAudit({
        transaction: tx,
        userId: req.user.userId,
        username: req.user.username,
        action: 'CREATE_BATCH',
        module: 'LabourAttendance',
        recordId: `${attendanceDate}_${saltpanId}`,
        newValue: { count: results.length, attendanceDate, saltpanId },
        ipAddress: req.clientIp,
      });

      return results;
    });

    res.status(201).json({ success: true, data: inserted });
  } catch (err) {
    next(err);
  }
}

async function listWorkAllocations(req, res, next) {
  try {
    const { page, limit, offset } = parsePagination(req.query);
    const scope = getSaltpanScopeFilter(req.user, 'wa.SaltpanId');
    const params = [
      { name: 'Offset', type: sql.Int, value: offset },
      { name: 'Limit', type: sql.Int, value: limit },
    ];
    const conds = [scope.clause];
    if (req.query.date) {
      conds.push('wa.AllocationDate = @Date');
      params.push({ name: 'Date', type: sql.Date, value: req.query.date });
    }
    const whereSql = conds.join(' AND ');
    const countRes = await executeQuery(`SELECT COUNT(*) AS Total FROM dbo.WorkAllocations wa WHERE ${whereSql}`, params);
    const rowsRes = await executeQuery(
      `SELECT wa.*, e.EmployeeCode, e.Name AS EmployeeName, s.PanNumber, s.PanName
       FROM dbo.WorkAllocations wa
       INNER JOIN dbo.Employees e ON e.EmployeeId = wa.EmployeeId
       INNER JOIN dbo.Saltpans s ON s.SaltpanId = wa.SaltpanId
       WHERE ${whereSql}
       ORDER BY wa.AllocationDate DESC, wa.AllocationId DESC
       OFFSET @Offset ROWS FETCH NEXT @Limit ROWS ONLY`,
      params
    );
    res.json(paginatedResponse(rowsRes.recordset, countRes.recordset[0].Total, page, limit));
  } catch (err) {
    next(err);
  }
}

async function createWorkAllocation(req, res, next) {
  try {
    const b = req.body;
    if (!hasSaltpanAccess(req.user, b.saltpanId)) {
      throw new ApiError(403, 'You do not have access to this saltpan');
    }
    const created = await withTransaction(async (tx, s) => {
      const dupWa = await new s.Request(tx)
        .input('AllocationDate', s.Date, b.allocationDate)
        .input('EmployeeId', s.Int, b.employeeId)
        .input('SaltpanId', s.Int, b.saltpanId)
        .input('Shift', s.NVarChar(20), b.shift)
        .query(`
          SELECT TOP 1 AllocationId FROM dbo.WorkAllocations
          WHERE AllocationDate = @AllocationDate AND EmployeeId = @EmployeeId AND SaltpanId = @SaltpanId AND Shift = @Shift
        `);
      if (dupWa.recordset[0]) {
        throw new ApiError(409, `Duplicate entry blocked: Work allocation already recorded for this employee on ${b.allocationDate} (${b.shift})`);
      }

      const ins = await new s.Request(tx)
        .input('AllocationDate', s.Date, b.allocationDate)
        .input('EmployeeId', s.Int, b.employeeId)
        .input('SaltpanId', s.Int, b.saltpanId)
        .input('Shift', s.NVarChar(20), b.shift)
        .input('TaskTitle', s.NVarChar(120), b.taskTitle)
        .input('WorkDescription', s.NVarChar(400), b.workDescription || null)
        .input('AllocatedBy', s.Int, req.user.userId)
        .query(`
          INSERT INTO dbo.WorkAllocations (AllocationDate, EmployeeId, SaltpanId, Shift, TaskTitle, WorkDescription, AllocatedBy)
          OUTPUT INSERTED.*
          VALUES (@AllocationDate, @EmployeeId, @SaltpanId, @Shift, @TaskTitle, @WorkDescription, @AllocatedBy)
        `);
      await logAudit({ transaction: tx, userId: req.user.userId, username: req.user.username, action: 'CREATE', module: 'WorkAllocations', recordId: ins.recordset[0].AllocationId, newValue: ins.recordset[0], ipAddress: req.clientIp });
      return ins.recordset[0];
    });
    res.status(201).json({ success: true, data: created });
  } catch (err) {
    next(err);
  }
}

async function getMonthlyWageSummary(req, res, next) {
  try {
    const now = new Date();
    const year = parseInt(req.query.year || now.getFullYear(), 10);
    const month = parseInt(req.query.month || (now.getMonth() + 1), 10);
    const scope = getSaltpanScopeFilter(req.user, 'la.SaltpanId');

    const rowsRes = await executeQuery(
      `SELECT
          e.EmployeeId,
          e.EmployeeCode,
          e.Name AS EmployeeName,
          e.EmploymentType,
          e.Designation,
          COALESCE(e.Location, MAX(s.Location), 'Unassigned') AS AreaLocation,
          e.WageRate AS CurrentDailyRate,
          SUM(CASE WHEN la.AttendanceStatus = 'PRESENT' THEN 1 ELSE 0 END) AS FullDaysPresent,
          SUM(CASE WHEN la.AttendanceStatus = 'HALF_DAY' THEN 1 ELSE 0 END) AS HalfDays,
          SUM(CASE WHEN la.AttendanceStatus = 'ABSENT' THEN 1 ELSE 0 END) AS DaysAbsent,
          SUM(la.WorkMultiplier) AS EffectiveDays,
          SUM(la.CalculatedWage) AS TotalWageAmount
       FROM dbo.LabourAttendance la
       INNER JOIN dbo.Employees e ON e.EmployeeId = la.EmployeeId
       LEFT JOIN dbo.Saltpans s ON s.SaltpanId = la.SaltpanId
       WHERE YEAR(la.AttendanceDate) = @Year
         AND MONTH(la.AttendanceDate) = @Month
         AND la.Status <> 'REJECTED'
         AND ${scope.clause}
       GROUP BY e.EmployeeId, e.EmployeeCode, e.Name, e.EmploymentType, e.Designation, e.Location, e.WageRate
       ORDER BY AreaLocation, e.EmployeeCode`,
      [
        { name: 'Year', type: sql.Int, value: year },
        { name: 'Month', type: sql.Int, value: month },
      ]
    );

    const areaRes = await executeQuery(
      `SELECT
          COALESCE(s.Location, e.Location, 'Unassigned') AS AreaLocation,
          COUNT(DISTINCT la.EmployeeId) AS WorkerCount,
          SUM(CASE WHEN la.AttendanceStatus = 'PRESENT' THEN 1 ELSE 0 END) AS FullDaysPresent,
          SUM(CASE WHEN la.AttendanceStatus = 'HALF_DAY' THEN 1 ELSE 0 END) AS HalfDays,
          SUM(CASE WHEN la.AttendanceStatus = 'ABSENT' THEN 1 ELSE 0 END) AS DaysAbsent,
          SUM(la.WorkMultiplier) AS TotalEffectiveDays,
          SUM(la.CalculatedWage) AS TotalWageAmount
       FROM dbo.LabourAttendance la
       INNER JOIN dbo.Employees e ON e.EmployeeId = la.EmployeeId
       LEFT JOIN dbo.Saltpans s ON s.SaltpanId = la.SaltpanId
       WHERE YEAR(la.AttendanceDate) = @Year
         AND MONTH(la.AttendanceDate) = @Month
         AND la.Status <> 'REJECTED'
         AND ${scope.clause}
       GROUP BY COALESCE(s.Location, e.Location, 'Unassigned')
       ORDER BY AreaLocation`,
      [
        { name: 'Year', type: sql.Int, value: year },
        { name: 'Month', type: sql.Int, value: month },
      ]
    );

    const totalWages = rowsRes.recordset.reduce((acc, r) => acc + Number(r.TotalWageAmount || 0), 0);
    res.json({
      success: true,
      data: {
        year,
        month,
        totalWages: Number(totalWages.toFixed(2)),
        areaSummary: areaRes.recordset,
        employees: rowsRes.recordset,
      },
    });
  } catch (err) {
    next(err);
  }
}

async function getAbsenceSummary(req, res, next) {
  try {
    const now = new Date();
    const year = parseInt(req.query.year || now.getFullYear(), 10);
    const month = parseInt(req.query.month || (now.getMonth() + 1), 10);
    const date = req.query.date || null;
    const location = (req.query.location || '').trim() || null;
    const scope = getSaltpanScopeFilter(req.user, 'la.SaltpanId');

    const dateFilter = date
      ? 'la.AttendanceDate = @Date'
      : 'YEAR(la.AttendanceDate) = @Year AND MONTH(la.AttendanceDate) = @Month';

    const params = [
      { name: 'Year', type: sql.Int, value: year },
      { name: 'Month', type: sql.Int, value: month },
      { name: 'Date', type: sql.Date, value: date },
      { name: 'Location', type: sql.NVarChar(150), value: location },
    ];

    const panRes = await executeQuery(
      `SELECT
          COALESCE(s.Location, e.Location, 'Unassigned') AS AreaLocation,
          s.SaltpanId,
          s.PanNumber,
          s.PanName,
          COUNT(*) AS AbsentCount,
          COUNT(DISTINCT la.EmployeeId) AS DistinctAbsentEmployees
       FROM dbo.LabourAttendance la
       INNER JOIN dbo.Employees e ON e.EmployeeId = la.EmployeeId
       LEFT JOIN dbo.Saltpans s ON s.SaltpanId = la.SaltpanId
       WHERE la.AttendanceStatus = 'ABSENT'
         AND la.Status <> 'REJECTED'
         AND ${dateFilter}
         AND ${scope.clause}
         AND (@Location IS NULL OR COALESCE(s.Location, e.Location) = @Location)
       GROUP BY COALESCE(s.Location, e.Location, 'Unassigned'), s.SaltpanId, s.PanNumber, s.PanName
       ORDER BY AreaLocation, s.PanNumber`,
      params
    );

    const detailRes = await executeQuery(
      `SELECT
          la.AttendanceId,
          la.AttendanceDate,
          la.Shift,
          COALESCE(s.Location, e.Location, 'Unassigned') AS AreaLocation,
          s.SaltpanId,
          s.PanNumber,
          s.PanName,
          e.EmployeeId,
          e.EmployeeCode,
          e.Name AS EmployeeName,
          e.Designation,
          e.EmploymentType,
          la.Remarks
       FROM dbo.LabourAttendance la
       INNER JOIN dbo.Employees e ON e.EmployeeId = la.EmployeeId
       LEFT JOIN dbo.Saltpans s ON s.SaltpanId = la.SaltpanId
       WHERE la.AttendanceStatus = 'ABSENT'
         AND la.Status <> 'REJECTED'
         AND ${dateFilter}
         AND ${scope.clause}
         AND (@Location IS NULL OR COALESCE(s.Location, e.Location) = @Location)
       ORDER BY la.AttendanceDate DESC, AreaLocation, s.PanNumber, e.EmployeeCode`,
      params
    );

    res.json({
      success: true,
      data: {
        year,
        month,
        date,
        totalAbsences: detailRes.recordset.length,
        panSummary: panRes.recordset,
        records: detailRes.recordset,
      },
    });
  } catch (err) {
    next(err);
  }
}

async function recordOrUpdateAbsence(req, res, next) {
  try {
    const { attendanceDate, saltpanId, shift = 'DAY', employeeId, remarks } = req.body;
    if (!attendanceDate || !saltpanId || !employeeId) {
      throw new ApiError(400, 'attendanceDate, saltpanId, and employeeId are required');
    }
    if (!hasSaltpanAccess(req.user, Number(saltpanId))) {
      throw new ApiError(403, 'You do not have access to this saltpan');
    }

    const saved = await withTransaction(async (tx, s) => {
      const empRes = await new s.Request(tx)
        .input('EmployeeId', s.Int, Number(employeeId))
        .query(`SELECT EmployeeId, Name, WageRate FROM dbo.Employees WHERE EmployeeId = @EmployeeId AND IsActive = 1`);
      const emp = empRes.recordset[0];
      if (!emp) throw new ApiError(404, 'Employee not found or inactive');

      const existing = await new s.Request(tx)
        .input('Date', s.Date, attendanceDate)
        .input('EmployeeId', s.Int, Number(employeeId))
        .query(`SELECT TOP 1 AttendanceId FROM dbo.LabourAttendance WHERE AttendanceDate = @Date AND EmployeeId = @EmployeeId`);

      let row;
      if (existing.recordset[0]) {
        const upd = await new s.Request(tx)
          .input('AttendanceId', s.BigInt, existing.recordset[0].AttendanceId)
          .input('SaltpanId', s.Int, Number(saltpanId))
          .input('Shift', s.NVarChar(20), shift)
          .input('RecordedBy', s.Int, req.user.userId)
          .input('Remarks', s.NVarChar(300), remarks || 'Marked absent by supervisor')
          .query(`
            UPDATE dbo.LabourAttendance
            SET SaltpanId = @SaltpanId,
                Shift = @Shift,
                AttendanceStatus = 'ABSENT',
                WorkMultiplier = 0,
                CalculatedWage = 0,
                RecordedBy = @RecordedBy,
                Remarks = @Remarks,
                UpdatedAt = SYSUTCDATETIME()
            OUTPUT INSERTED.*
            WHERE AttendanceId = @AttendanceId
          `);
        row = upd.recordset[0];
      } else {
        const ins = await new s.Request(tx)
          .input('AttendanceDate', s.Date, attendanceDate)
          .input('EmployeeId', s.Int, Number(employeeId))
          .input('SaltpanId', s.Int, Number(saltpanId))
          .input('Shift', s.NVarChar(20), shift)
          .input('DailyWageRate', s.Decimal(12, 2), emp.WageRate)
          .input('RecordedBy', s.Int, req.user.userId)
          .input('Remarks', s.NVarChar(300), remarks || 'Marked absent by supervisor')
          .input('Status', s.NVarChar(30), req.user.role === 'SUPERVISOR' ? 'SUBMITTED' : 'APPROVED')
          .query(`
            INSERT INTO dbo.LabourAttendance
              (AttendanceDate, EmployeeId, SaltpanId, Shift, AttendanceStatus, WorkMultiplier, DailyWageRate, CalculatedWage, WorkDescription, RecordedBy, Remarks, Status)
            OUTPUT INSERTED.*
            VALUES
              (@AttendanceDate, @EmployeeId, @SaltpanId, @Shift, 'ABSENT', 0, @DailyWageRate, 0, 'Absent', @RecordedBy, @Remarks, @Status)
          `);
        row = ins.recordset[0];
      }

      await logAudit({
        transaction: tx,
        userId: req.user.userId,
        username: req.user.username,
        action: existing.recordset[0] ? 'UPDATE_ABSENCE' : 'CREATE_ABSENCE',
        module: 'LabourAttendance',
        recordId: row.AttendanceId,
        newValue: row,
        ipAddress: req.clientIp,
      });
      return row;
    });

    res.status(201).json({ success: true, data: saved, message: 'Employee absence updated' });
  } catch (err) {
    next(err);
  }
}

async function getAreaSupervisors(req, res, next) {
  try {
    const result = await executeQuery(`
      SELECT
        u.UserId,
        u.Username,
        u.FullName,
        u.Email,
        u.IsActive,
        COALESCE(s.Location, 'Unassigned') AS AreaLocation,
        s.SaltpanId,
        s.PanNumber,
        s.PanName
      FROM dbo.Users u
      INNER JOIN dbo.Roles r ON r.RoleId = u.RoleId
      LEFT JOIN dbo.UserSaltpanAssignments usa ON usa.UserId = u.UserId AND usa.IsActive = 1
      LEFT JOIN dbo.Saltpans s ON s.SaltpanId = usa.SaltpanId AND s.IsActive = 1
      WHERE r.RoleName = 'SUPERVISOR' AND u.IsActive = 1
      ORDER BY AreaLocation, u.FullName, s.PanNumber
    `);

    res.json({ success: true, data: result.recordset });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  listAttendance,
  markAttendance,
  listWorkAllocations,
  createWorkAllocation,
  getMonthlyWageSummary,
  getAbsenceSummary,
  recordOrUpdateAbsence,
  getAreaSupervisors,
};
