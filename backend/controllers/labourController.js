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
          e.WageRate AS CurrentDailyRate,
          SUM(CASE WHEN la.AttendanceStatus = 'PRESENT' THEN 1 ELSE 0 END) AS FullDaysPresent,
          SUM(CASE WHEN la.AttendanceStatus = 'HALF_DAY' THEN 1 ELSE 0 END) AS HalfDays,
          SUM(CASE WHEN la.AttendanceStatus = 'ABSENT' THEN 1 ELSE 0 END) AS DaysAbsent,
          SUM(la.WorkMultiplier) AS EffectiveDays,
          SUM(la.CalculatedWage) AS TotalWageAmount
       FROM dbo.LabourAttendance la
       INNER JOIN dbo.Employees e ON e.EmployeeId = la.EmployeeId
       WHERE YEAR(la.AttendanceDate) = @Year
         AND MONTH(la.AttendanceDate) = @Month
         AND la.Status <> 'REJECTED'
         AND ${scope.clause}
       GROUP BY e.EmployeeId, e.EmployeeCode, e.Name, e.EmploymentType, e.Designation, e.WageRate
       ORDER BY e.EmployeeCode`,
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
        employees: rowsRes.recordset,
      },
    });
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
};
