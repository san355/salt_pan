const { executeQuery, withTransaction, sql } = require('../config/db');
const ApiError = require('../utils/apiError');
const { logAudit } = require('../utils/auditLogger');
const { createNotification } = require('../utils/notificationHelper');
const { syncDailySalaryLedger, getRecentSalaryLedger } = require('../services/salaryLedgerService');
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

    await syncDailySalaryLedger(attendanceDate);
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

    await syncDailySalaryLedger(attendanceDate);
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

// ============================================================================
// WORKER PERMISSION REQUESTS (Supervisor seeks Manager permission with photo & reason)
// ============================================================================
async function listWorkerPermissionRequests(req, res, next) {
  try {
    const status = (req.query.status || '').trim() || null;
    const conds = ['1=1'];
    const params = [];
    if (req.user.role === 'SUPERVISOR') {
      conds.push('w.RequestedBy = @UserId');
      params.push({ name: 'UserId', type: sql.Int, value: req.user.userId });
    }
    if (status) {
      conds.push('w.Status = @Status');
      params.push({ name: 'Status', type: sql.NVarChar(30), value: status });
    }
    const r = await executeQuery(
      `SELECT TOP 100 w.*,
              s.PanNumber, s.PanName, COALESCE(w.Location, s.Location) AS AreaLocation,
              ru.FullName AS RequestedByName,
              rv.FullName AS ReviewedByName
       FROM dbo.WorkerPermissionRequests w
       LEFT JOIN dbo.Saltpans s ON s.SaltpanId = w.SaltpanId
       INNER JOIN dbo.Users ru ON ru.UserId = w.RequestedBy
       LEFT JOIN dbo.Users rv ON rv.UserId = w.ReviewedBy
       WHERE ${conds.join(' AND ')}
       ORDER BY CASE WHEN w.Status = 'PENDING' THEN 0 ELSE 1 END, w.RequestDate DESC, w.RequestId DESC`,
      params
    );
    res.json({ success: true, data: r.recordset });
  } catch (err) {
    next(err);
  }
}

async function createWorkerPermissionRequest(req, res, next) {
  try {
    const {
      requestDate,
      saltpanId = null,
      location = null,
      requestedWorkersCount,
      reason,
      proofPhotoUrl,
    } = req.body;

    const workersNeeded = parseInt(requestedWorkersCount, 10);
    if (!Number.isInteger(workersNeeded) || workersNeeded < 1) {
      throw new ApiError(400, 'Please enter the number of workers needed (at least 1)');
    }
    if (!reason || String(reason).trim().length < 3) {
      throw new ApiError(400, 'Please enter the reason for requesting workers');
    }
    if (!proofPhotoUrl || !String(proofPhotoUrl).trim()) {
      throw new ApiError(400, 'Photo proof is required when requesting Manager permission');
    }

    const rDate = requestDate || new Date().toISOString().slice(0, 10);
    const sid = saltpanId ? Number(saltpanId) : null;
    if (sid && !hasSaltpanAccess(req.user, sid)) {
      throw new ApiError(403, 'You do not have access to the selected saltpan');
    }

    const created = await withTransaction(async (tx, s) => {
      const dup = await new s.Request(tx)
        .input('RequestedBy', s.Int, req.user.userId)
        .input('RequestDate', s.Date, rDate)
        .input('SaltpanId', s.Int, sid || 0)
        .input('Count', s.Int, workersNeeded)
        .input('Reason', s.NVarChar(1000), String(reason).trim().toLowerCase())
        .query(`
          SELECT TOP 1 RequestId FROM dbo.WorkerPermissionRequests
          WHERE RequestedBy = @RequestedBy
            AND RequestDate = @RequestDate
            AND ISNULL(SaltpanId, 0) = @SaltpanId
            AND RequestedWorkersCount = @Count
            AND LOWER(LTRIM(RTRIM(Reason))) = @Reason
            AND Status = 'PENDING'
        `);
      if (dup.recordset[0]) {
        throw new ApiError(409, 'Duplicate entry blocked: Identical worker permission request is already pending Manager approval');
      }

      const ins = await new s.Request(tx)
        .input('RequestDate', s.Date, rDate)
        .input('SaltpanId', s.Int, sid)
        .input('Location', s.NVarChar(150), location ? String(location).trim() : null)
        .input('RequestedWorkersCount', s.Int, workersNeeded)
        .input('Reason', s.NVarChar(1000), String(reason).trim())
        .input('ProofPhotoUrl', s.NVarChar(500), String(proofPhotoUrl).trim())
        .input('RequestedBy', s.Int, req.user.userId)
        .query(`
          INSERT INTO dbo.WorkerPermissionRequests
            (RequestDate, SaltpanId, Location, RequestedWorkersCount, Reason, ProofPhotoUrl, Status, RequestedBy)
          OUTPUT INSERTED.*
          VALUES
            (@RequestDate, @SaltpanId, @Location, @RequestedWorkersCount, @Reason, @ProofPhotoUrl, 'PENDING', @RequestedBy)
        `);

      const row = ins.recordset[0];
      const msg = `${req.user.fullName || req.user.username} requested permission for ${workersNeeded} workers on ${rDate}. Reason: ${String(reason).trim()}`;
      for (const roleTarget of ['MANAGER', 'MD']) {
        await createNotification({
          transaction: tx,
          roleTarget,
          title: `Worker Permission Needed (${workersNeeded} Workers)`,
          message: msg,
          notificationType: 'WORKER_PERMISSION',
          relatedModule: 'WorkerPermissionRequests',
          relatedRecordId: row.RequestId,
        });
      }

      await logAudit({
        transaction: tx,
        userId: req.user.userId,
        username: req.user.username,
        action: 'CREATE',
        module: 'WorkerPermissionRequests',
        recordId: row.RequestId,
        newValue: row,
        ipAddress: req.clientIp,
      });
      return row;
    });

    res.status(201).json({ success: true, data: created, message: 'Permission request sent to Manager with photo proof' });
  } catch (err) {
    next(err);
  }
}

async function reviewWorkerPermissionRequest(req, res, next) {
  try {
    const id = parseInt(req.params.id, 10);
    const { action, managerRemarks = null } = req.body;
    if (!['APPROVED', 'REJECTED'].includes(action)) {
      throw new ApiError(400, 'Action must be APPROVED or REJECTED');
    }

    const updated = await withTransaction(async (tx, s) => {
      const prevRes = await new s.Request(tx)
        .input('Id', s.Int, id)
        .query(`SELECT * FROM dbo.WorkerPermissionRequests WITH (UPDLOCK) WHERE RequestId = @Id`);
      const prev = prevRes.recordset[0];
      if (!prev) throw new ApiError(404, 'Worker permission request not found');
      if (prev.Status !== 'PENDING') {
        throw new ApiError(400, `Request has already been ${prev.Status.toLowerCase()}`);
      }

      const upd = await new s.Request(tx)
        .input('Id', s.Int, id)
        .input('Status', s.NVarChar(30), action)
        .input('ReviewedBy', s.Int, req.user.userId)
        .input('ManagerRemarks', s.NVarChar(500), managerRemarks ? String(managerRemarks).trim() : null)
        .query(`
          UPDATE dbo.WorkerPermissionRequests
          SET Status = @Status, ReviewedBy = @ReviewedBy, ReviewedAt = SYSUTCDATETIME(),
              ManagerRemarks = @ManagerRemarks, UpdatedAt = SYSUTCDATETIME()
          OUTPUT INSERTED.*
          WHERE RequestId = @Id
        `);

      await createNotification({
        transaction: tx,
        userId: prev.RequestedBy,
        title: `Worker Permission ${action} (${prev.RequestedWorkersCount} Workers)`,
        message: managerRemarks
          ? `Manager ${action.toLowerCase()} your request for ${prev.RequestedWorkersCount} workers: ${managerRemarks}`
          : `Manager ${action.toLowerCase()} your request for ${prev.RequestedWorkersCount} workers.`,
        notificationType: 'WORKER_PERMISSION_DECISION',
        relatedModule: 'WorkerPermissionRequests',
        relatedRecordId: id,
      });

      await logAudit({
        transaction: tx,
        userId: req.user.userId,
        username: req.user.username,
        action,
        module: 'WorkerPermissionRequests',
        recordId: id,
        previousValue: prev,
        newValue: upd.recordset[0],
        ipAddress: req.clientIp,
      });

      return upd.recordset[0];
    });

    res.json({ success: true, data: updated, message: `Worker permission ${action.toLowerCase()}` });
  } catch (err) {
    next(err);
  }
}

// ============================================================================
// WORKER SALARY PAYMENTS & DAILY AUTO-UPDATED SALARY LEDGER
// ============================================================================
async function getSalaryLedgerSummary(req, res, next) {
  try {
    const today = new Date().toISOString().slice(0, 10);
    const summary = await syncDailySalaryLedger(today);
    const [ledgerRows, paymentsRes] = await Promise.all([
      getRecentSalaryLedger(30),
      executeQuery(`
        SELECT TOP 50 p.*, e.EmployeeCode, e.Name AS EmployeeName, s.PanNumber, u.FullName AS PaidByName
        FROM dbo.WorkerSalaryPayments p
        LEFT JOIN dbo.Employees e ON e.EmployeeId = p.EmployeeId
        LEFT JOIN dbo.Saltpans s ON s.SaltpanId = p.SaltpanId
        INNER JOIN dbo.Users u ON u.UserId = p.PaidBy
        ORDER BY p.PaymentDate DESC, p.PaymentId DESC
      `),
    ]);
    res.json({
      success: true,
      data: {
        summary,
        dailyLedger: ledgerRows,
        payments: paymentsRes.recordset,
      },
    });
  } catch (err) {
    next(err);
  }
}

async function recordSalaryPayment(req, res, next) {
  try {
    const {
      paymentDate,
      employeeId = null,
      saltpanId = null,
      location = null,
      amountPaid,
      paymentMethod = 'CASH',
      referenceNumber = null,
      remarks = null,
    } = req.body;

    const amount = Number(amountPaid);
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new ApiError(400, 'Amount paid must be greater than 0');
    }
    const pDate = paymentDate || new Date().toISOString().slice(0, 10);

    const created = await withTransaction(async (tx, s) => {
      const dup = await new s.Request(tx)
        .input('PaymentDate', s.Date, pDate)
        .input('EmployeeId', s.Int, employeeId ? Number(employeeId) : 0)
        .input('AmountPaid', s.Decimal(14, 2), amount)
        .input('Ref', s.NVarChar(80), (referenceNumber || '').trim().toLowerCase())
        .query(`
          SELECT TOP 1 PaymentId FROM dbo.WorkerSalaryPayments
          WHERE PaymentDate = @PaymentDate
            AND ISNULL(EmployeeId, 0) = @EmployeeId
            AND AmountPaid = @AmountPaid
            AND LOWER(LTRIM(RTRIM(ISNULL(ReferenceNumber, '')))) = @Ref
        `);
      if (dup.recordset[0]) {
        throw new ApiError(409, `Duplicate entry blocked: Identical salary payment of ₹${amount} already recorded on ${pDate}`);
      }

      const ins = await new s.Request(tx)
        .input('PaymentDate', s.Date, pDate)
        .input('EmployeeId', s.Int, employeeId ? Number(employeeId) : null)
        .input('SaltpanId', s.Int, saltpanId ? Number(saltpanId) : null)
        .input('Location', s.NVarChar(150), location ? String(location).trim() : null)
        .input('AmountPaid', s.Decimal(14, 2), amount)
        .input('PaymentMethod', s.NVarChar(30), paymentMethod)
        .input('ReferenceNumber', s.NVarChar(80), referenceNumber ? String(referenceNumber).trim() : null)
        .input('Remarks', s.NVarChar(400), remarks ? String(remarks).trim() : null)
        .input('PaidBy', s.Int, req.user.userId)
        .query(`
          INSERT INTO dbo.WorkerSalaryPayments
            (PaymentDate, EmployeeId, SaltpanId, Location, AmountPaid, PaymentMethod, ReferenceNumber, Remarks, PaidBy)
          OUTPUT INSERTED.*
          VALUES
            (@PaymentDate, @EmployeeId, @SaltpanId, @Location, @AmountPaid, @PaymentMethod, @ReferenceNumber, @Remarks, @PaidBy)
        `);

      await logAudit({
        transaction: tx,
        userId: req.user.userId,
        username: req.user.username,
        action: 'CREATE',
        module: 'WorkerSalaryPayments',
        recordId: ins.recordset[0].PaymentId,
        newValue: ins.recordset[0],
        ipAddress: req.clientIp,
      });

      return ins.recordset[0];
    });

    const summary = await syncDailySalaryLedger();
    res.status(201).json({ success: true, data: { payment: created, summary }, message: 'Salary payment recorded and daily balance updated' });
  } catch (err) {
    next(err);
  }
}

let ganganiTableEnsured = false;
async function ensureGanganisTable() {
  if (ganganiTableEnsured) return;
  await executeQuery(`
    IF OBJECT_ID('dbo.Ganganis', 'U') IS NULL
    BEGIN
      CREATE TABLE dbo.Ganganis (
        GanganiId INT IDENTITY(1,1) PRIMARY KEY,
        GanganiName NVARCHAR(150) NOT NULL,
        AreaName NVARCHAR(150) NOT NULL,
        ChosenPlotIds NVARCHAR(MAX) NULL,
        ChosenPlotNames NVARCHAR(MAX) NULL,
        CreatedBy INT NULL,
        IsActive BIT NOT NULL DEFAULT 1,
        CreatedAt DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        UpdatedAt DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
      );
    END
  `);
  ganganiTableEnsured = true;
}

async function listGanganis(req, res, next) {
  try {
    await ensureGanganisTable();
    const r = await executeQuery(`
      SELECT GanganiId, GanganiName, AreaName, ChosenPlotIds, ChosenPlotNames, CreatedBy, IsActive, CreatedAt, UpdatedAt
      FROM dbo.Ganganis
      WHERE IsActive = 1
      ORDER BY GanganiId DESC
    `);
    const rows = (r.recordset || []).map((row) => {
      let plotIds = [];
      let plotNames = [];
      try {
        plotIds = row.ChosenPlotIds ? JSON.parse(row.ChosenPlotIds) : [];
      } catch { plotIds = []; }
      try {
        plotNames = row.ChosenPlotNames ? JSON.parse(row.ChosenPlotNames) : [];
      } catch {
        plotNames = row.ChosenPlotNames ? String(row.ChosenPlotNames).split(',').map((s) => s.trim()).filter(Boolean) : [];
      }
      return { ...row, plotIds, plotNames };
    });
    res.json({ success: true, data: rows });
  } catch (err) {
    next(err);
  }
}

async function createGangani(req, res, next) {
  try {
    await ensureGanganisTable();
    const ganganiName = String(req.body?.ganganiName || '').trim();
    const areaName = String(req.body?.areaName || '').trim();
    const plotIds = Array.isArray(req.body?.plotIds) ? req.body.plotIds.map(Number).filter(Number.isFinite) : [];
    const plotNames = Array.isArray(req.body?.plotNames) ? req.body.plotNames.map((s) => String(s).trim()).filter(Boolean) : [];

    if (!ganganiName) throw new ApiError(400, 'Gangani name is required');
    if (!areaName) throw new ApiError(400, 'Area is required');
    if (plotIds.length === 0 && plotNames.length === 0) throw new ApiError(400, 'Please choose at least one plot');

    const r = await executeQuery(
      `INSERT INTO dbo.Ganganis (GanganiName, AreaName, ChosenPlotIds, ChosenPlotNames, CreatedBy, IsActive)
       OUTPUT INSERTED.*
       VALUES (@GanganiName, @AreaName, @ChosenPlotIds, @ChosenPlotNames, @CreatedBy, 1)`,
      [
        { name: 'GanganiName', type: sql.NVarChar(150), value: ganganiName },
        { name: 'AreaName', type: sql.NVarChar(150), value: areaName },
        { name: 'ChosenPlotIds', type: sql.NVarChar(sql.MAX), value: JSON.stringify(plotIds) },
        { name: 'ChosenPlotNames', type: sql.NVarChar(sql.MAX), value: JSON.stringify(plotNames) },
        { name: 'CreatedBy', type: sql.Int, value: req.user?.userId || null },
      ]
    );
    const created = r.recordset[0];
    res.status(201).json({
      success: true,
      data: { ...created, plotIds, plotNames },
      message: 'Gangani added successfully',
    });
  } catch (err) {
    next(err);
  }
}

async function updateGangani(req, res, next) {
  try {
    await ensureGanganisTable();
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id) || id <= 0) throw new ApiError(400, 'Invalid Gangani ID');
    const ganganiName = String(req.body?.ganganiName || '').trim();
    const areaName = String(req.body?.areaName || '').trim();
    const plotIds = Array.isArray(req.body?.plotIds) ? req.body.plotIds.map(Number).filter(Number.isFinite) : [];
    const plotNames = Array.isArray(req.body?.plotNames) ? req.body.plotNames.map((s) => String(s).trim()).filter(Boolean) : [];

    if (!ganganiName) throw new ApiError(400, 'Gangani name is required');
    if (!areaName) throw new ApiError(400, 'Area is required');
    if (plotIds.length === 0 && plotNames.length === 0) throw new ApiError(400, 'Please choose at least one plot');

    const r = await executeQuery(
      `UPDATE dbo.Ganganis
       SET GanganiName = @GanganiName,
           AreaName = @AreaName,
           ChosenPlotIds = @ChosenPlotIds,
           ChosenPlotNames = @ChosenPlotNames,
           UpdatedAt = SYSUTCDATETIME()
       OUTPUT INSERTED.*
       WHERE GanganiId = @GanganiId AND IsActive = 1`,
      [
        { name: 'GanganiId', type: sql.Int, value: id },
        { name: 'GanganiName', type: sql.NVarChar(150), value: ganganiName },
        { name: 'AreaName', type: sql.NVarChar(150), value: areaName },
        { name: 'ChosenPlotIds', type: sql.NVarChar(sql.MAX), value: JSON.stringify(plotIds) },
        { name: 'ChosenPlotNames', type: sql.NVarChar(sql.MAX), value: JSON.stringify(plotNames) },
      ]
    );
    if (!r.recordset[0]) throw new ApiError(404, 'Gangani not found');
    res.json({
      success: true,
      data: { ...r.recordset[0], plotIds, plotNames },
      message: 'Gangani updated successfully',
    });
  } catch (err) {
    next(err);
  }
}

async function deleteGangani(req, res, next) {
  try {
    await ensureGanganisTable();
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id) || id <= 0) throw new ApiError(400, 'Invalid Gangani ID');
    const r = await executeQuery(
      `UPDATE dbo.Ganganis SET IsActive = 0, UpdatedAt = SYSUTCDATETIME() OUTPUT INSERTED.GanganiId WHERE GanganiId = @GanganiId AND IsActive = 1`,
      [{ name: 'GanganiId', type: sql.Int, value: id }]
    );
    if (!r.recordset[0]) throw new ApiError(404, 'Gangani not found');
    res.json({ success: true, message: 'Gangani deleted' });
  } catch (err) {
    next(err);
  }
}

let ganganiLabourTableEnsured = false;
async function ensureGanganiLabourTable() {
  if (ganganiLabourTableEnsured) return;
  await executeQuery(`
    IF OBJECT_ID('dbo.GanganiLabourEntries', 'U') IS NULL
    BEGIN
      CREATE TABLE dbo.GanganiLabourEntries (
        EntryId INT IDENTITY(1,1) PRIMARY KEY,
        EntryDate DATE NOT NULL,
        GanganiId INT NOT NULL,
        GanganiName NVARCHAR(150) NOT NULL,
        AreaName NVARCHAR(150) NULL,
        WorkerCategory NVARCHAR(30) NOT NULL,
        LabourCount INT NOT NULL,
        PerSalary DECIMAL(12,2) NOT NULL,
        TotalSalary DECIMAL(14,2) NOT NULL,
        EnteredBy INT NULL,
        EnteredByName NVARCHAR(150) NULL,
        IsActive BIT NOT NULL DEFAULT 1,
        CreatedAt DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
      );
    END
  `);
  ganganiLabourTableEnsured = true;
}

async function listGanganiEntries(req, res, next) {
  try {
    await ensureGanganiLabourTable();
    const r = await executeQuery(`
      SELECT EntryId, EntryDate, GanganiId, GanganiName, AreaName, WorkerCategory,
             LabourCount, PerSalary, TotalSalary, EnteredBy, EnteredByName, CreatedAt
      FROM dbo.GanganiLabourEntries
      WHERE IsActive = 1
      ORDER BY EntryDate DESC, EntryId DESC
    `);
    res.json({ success: true, data: r.recordset || [] });
  } catch (err) {
    next(err);
  }
}

async function getGanganiWeeklySummary(req, res, next) {
  try {
    await ensureGanganiLabourTable();
    const r = await executeQuery(`
      SELECT
        DATEADD(day, (DATEDIFF(day, '1900-01-01', EntryDate) / 7) * 7, '1900-01-01') AS WeekStart,
        DATEADD(day, ((DATEDIFF(day, '1900-01-01', EntryDate) / 7) * 7) + 6, '1900-01-01') AS WeekEnd,
        GanganiId,
        GanganiName,
        AreaName,
        WorkerCategory,
        SUM(LabourCount) AS TotalLabourCount,
        SUM(TotalSalary) AS TotalSalary,
        COUNT(*) AS EntryCount
      FROM dbo.GanganiLabourEntries
      WHERE IsActive = 1
      GROUP BY
        DATEADD(day, (DATEDIFF(day, '1900-01-01', EntryDate) / 7) * 7, '1900-01-01'),
        DATEADD(day, ((DATEDIFF(day, '1900-01-01', EntryDate) / 7) * 7) + 6, '1900-01-01'),
        GanganiId,
        GanganiName,
        AreaName,
        WorkerCategory
      ORDER BY WeekStart DESC, GanganiName ASC, WorkerCategory ASC
    `);
    res.json({ success: true, data: r.recordset || [] });
  } catch (err) {
    next(err);
  }
}

async function createGanganiEntry(req, res, next) {
  try {
    await ensureGanganisTable();
    await ensureGanganiLabourTable();
    const entryDate = String(req.body?.entryDate || new Date().toISOString().slice(0, 10)).slice(0, 10);
    const ganganiId = parseInt(req.body?.ganganiId, 10);
    const labourCount = parseInt(req.body?.labourCount, 10);
    const perSalary = Number(req.body?.perSalary);

    if (!Number.isInteger(ganganiId) || ganganiId <= 0) {
      throw new ApiError(400, 'Please choose a Gangani');
    }
    const rawCat = String(req.body?.workerCategory || '').trim();
    if (!rawCat) {
      throw new ApiError(400, 'Please choose a category');
    }
    const workerCategory = rawCat.slice(0, 100);
    if (!Number.isInteger(labourCount) || labourCount <= 0) {
      throw new ApiError(400, 'Labour count must be greater than 0');
    }
    if (!Number.isFinite(perSalary) || perSalary < 0) {
      throw new ApiError(400, 'Per salary must be 0 or greater');
    }

    const gRes = await executeQuery(
      `SELECT TOP 1 GanganiId, GanganiName, AreaName FROM dbo.Ganganis WHERE GanganiId = @GanganiId AND IsActive = 1`,
      [{ name: 'GanganiId', type: sql.Int, value: ganganiId }]
    );
    const gangani = gRes.recordset[0];
    if (!gangani) throw new ApiError(404, 'Selected Gangani not found');

    const totalSalary = Number((labourCount * perSalary).toFixed(2));
    const ins = await executeQuery(
      `INSERT INTO dbo.GanganiLabourEntries
        (EntryDate, GanganiId, GanganiName, AreaName, WorkerCategory, LabourCount, PerSalary, TotalSalary, EnteredBy, EnteredByName, IsActive)
       OUTPUT INSERTED.*
       VALUES
        (@EntryDate, @GanganiId, @GanganiName, @AreaName, @WorkerCategory, @LabourCount, @PerSalary, @TotalSalary, @EnteredBy, @EnteredByName, 1)`,
      [
        { name: 'EntryDate', type: sql.Date, value: entryDate },
        { name: 'GanganiId', type: sql.Int, value: gangani.GanganiId },
        { name: 'GanganiName', type: sql.NVarChar(150), value: gangani.GanganiName },
        { name: 'AreaName', type: sql.NVarChar(150), value: gangani.AreaName || null },
        { name: 'WorkerCategory', type: sql.NVarChar(100), value: workerCategory },
        { name: 'LabourCount', type: sql.Int, value: labourCount },
        { name: 'PerSalary', type: sql.Decimal(12, 2), value: perSalary },
        { name: 'TotalSalary', type: sql.Decimal(14, 2), value: totalSalary },
        { name: 'EnteredBy', type: sql.Int, value: req.user?.userId || null },
        { name: 'EnteredByName', type: sql.NVarChar(150), value: req.user?.fullName || req.user?.username || null },
      ]
    );
    res.status(201).json({
      success: true,
      data: ins.recordset[0],
      message: 'Gangani labour entry saved',
    });
  } catch (err) {
    next(err);
  }
}

async function deleteGanganiEntry(req, res, next) {
  try {
    await ensureGanganiLabourTable();
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id) || id <= 0) throw new ApiError(400, 'Invalid entry ID');
    const r = await executeQuery(
      `UPDATE dbo.GanganiLabourEntries SET IsActive = 0 OUTPUT INSERTED.EntryId WHERE EntryId = @EntryId AND IsActive = 1`,
      [{ name: 'EntryId', type: sql.Int, value: id }]
    );
    if (!r.recordset[0]) throw new ApiError(404, 'Entry not found');
    res.json({ success: true, message: 'Entry deleted' });
  } catch (err) {
    next(err);
  }
}

let ganganiCategoriesTableEnsured = false;
async function ensureGanganiCategoriesTable() {
  if (ganganiCategoriesTableEnsured) return;
  await executeQuery(`
    IF OBJECT_ID('dbo.GanganiCategories', 'U') IS NULL
    BEGIN
      CREATE TABLE dbo.GanganiCategories (
        CategoryId INT IDENTITY(1,1) PRIMARY KEY,
        CategoryName NVARCHAR(100) NOT NULL,
        IsActive BIT NOT NULL DEFAULT 1,
        CreatedAt DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
      );
    END
    IF NOT EXISTS (SELECT 1 FROM dbo.GanganiCategories WHERE IsActive = 1)
    BEGIN
      INSERT INTO dbo.GanganiCategories (CategoryName, IsActive)
      VALUES ('Male', 1), ('Female', 1), ('Water Man', 1);
    END
  `);
  ganganiCategoriesTableEnsured = true;
}

async function listGanganiCategories(req, res, next) {
  try {
    await ensureGanganiCategoriesTable();
    const r = await executeQuery(`
      SELECT CategoryId, CategoryName, CreatedAt
      FROM dbo.GanganiCategories
      WHERE IsActive = 1
      ORDER BY CategoryId ASC
    `);
    res.json({ success: true, data: r.recordset || [] });
  } catch (err) {
    next(err);
  }
}

async function createGanganiCategory(req, res, next) {
  try {
    await ensureGanganiCategoriesTable();
    const categoryName = String(req.body?.categoryName || '').trim();
    if (!categoryName) throw new ApiError(400, 'Category name is required');
    const dup = await executeQuery(
      `SELECT TOP 1 CategoryId FROM dbo.GanganiCategories WHERE IsActive = 1 AND LOWER(LTRIM(RTRIM(CategoryName))) = LOWER(@CategoryName)`,
      [{ name: 'CategoryName', type: sql.NVarChar(100), value: categoryName }]
    );
    if (dup.recordset[0]) throw new ApiError(409, 'Category already exists');
    const ins = await executeQuery(
      `INSERT INTO dbo.GanganiCategories (CategoryName, IsActive) OUTPUT INSERTED.* VALUES (@CategoryName, 1)`,
      [{ name: 'CategoryName', type: sql.NVarChar(100), value: categoryName }]
    );
    res.status(201).json({ success: true, data: ins.recordset[0], message: 'Category added' });
  } catch (err) {
    next(err);
  }
}

async function deleteGanganiCategory(req, res, next) {
  try {
    await ensureGanganiCategoriesTable();
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id) || id <= 0) throw new ApiError(400, 'Invalid category ID');
    const r = await executeQuery(
      `UPDATE dbo.GanganiCategories SET IsActive = 0 OUTPUT INSERTED.CategoryId WHERE CategoryId = @CategoryId AND IsActive = 1`,
      [{ name: 'CategoryId', type: sql.Int, value: id }]
    );
    if (!r.recordset[0]) throw new ApiError(404, 'Category not found');
    res.json({ success: true, message: 'Category deleted' });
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
  listWorkerPermissionRequests,
  createWorkerPermissionRequest,
  reviewWorkerPermissionRequest,
  getSalaryLedgerSummary,
  recordSalaryPayment,
  listGanganis,
  createGangani,
  updateGangani,
  deleteGangani,
  listGanganiCategories,
  createGanganiCategory,
  deleteGanganiCategory,
  listGanganiEntries,
  getGanganiWeeklySummary,
  createGanganiEntry,
  deleteGanganiEntry,
};
