const { executeQuery, withTransaction, sql } = require('../config/db');
const ApiError = require('../utils/apiError');
const { logAudit } = require('../utils/auditLogger');
const { createNotification } = require('../utils/notificationHelper');
const { parsePagination, paginatedResponse } = require('../utils/queryPagination');
const { getSaltpanScopeFilter, hasSaltpanAccess } = require('../middleware/rbac');

async function listMaintenanceLogs(req, res, next) {
  try {
    const { page, limit, offset } = parsePagination(req.query);
    const panScope = getSaltpanScopeFilter(req.user, 'm.SaltpanId');
    const conds = [panScope.clause];
    const params = [
      { name: 'Offset', type: sql.Int, value: offset },
      { name: 'Limit', type: sql.Int, value: limit },
    ];
    if (req.query.status) {
      conds.push('m.Status = @Status');
      params.push({ name: 'Status', type: sql.NVarChar(20), value: req.query.status });
    }
    if (req.query.equipmentId) {
      conds.push('m.EquipmentId = @EquipmentId');
      params.push({ name: 'EquipmentId', type: sql.Int, value: parseInt(req.query.equipmentId, 10) });
    }
    const whereSql = conds.join(' AND ');
    const countRes = await executeQuery(`SELECT COUNT(*) AS Total FROM dbo.MaintenanceLogs m WHERE ${whereSql}`, params);
    const rowsRes = await executeQuery(
      `SELECT m.*, eq.EquipmentCode, eq.EquipmentName, eq.EquipmentType, s.PanNumber, s.PanName, u.FullName AS ReportedByName
       FROM dbo.MaintenanceLogs m
       INNER JOIN dbo.Equipment eq ON eq.EquipmentId = m.EquipmentId
       LEFT JOIN dbo.Saltpans s ON s.SaltpanId = m.SaltpanId
       INNER JOIN dbo.Users u ON u.UserId = m.ReportedBy
       WHERE ${whereSql}
       ORDER BY m.RequestDate DESC, m.MaintenanceId DESC
       OFFSET @Offset ROWS FETCH NEXT @Limit ROWS ONLY`,
      params
    );
    res.json(paginatedResponse(rowsRes.recordset, countRes.recordset[0].Total, page, limit));
  } catch (err) {
    next(err);
  }
}

async function createMaintenanceLog(req, res, next) {
  try {
    const b = req.body;
    if (!b.saltpanId || !hasSaltpanAccess(req.user, b.saltpanId)) {
      throw new ApiError(403, 'A pan assigned to you is required for this maintenance entry');
    }
    const created = await withTransaction(async (tx, s) => {
      const equipmentRes = await new s.Request(tx)
        .input('EquipmentId', s.Int, b.equipmentId)
        .query(`
          SELECT e.SaltpanId, s.IsActive AS AssignedPanIsActive
          FROM dbo.Equipment e
          LEFT JOIN dbo.Saltpans s ON s.SaltpanId = e.SaltpanId
          WHERE e.EquipmentId = @EquipmentId
        `);
      const equipment = equipmentRes.recordset[0];
      if (!equipment) throw new ApiError(404, 'Equipment not found');
      if (equipment.SaltpanId && equipment.AssignedPanIsActive && Number(equipment.SaltpanId) !== Number(b.saltpanId)) {
        throw new ApiError(400, 'Selected pan does not match the equipment assignment');
      }

      const ins = await new s.Request(tx)
        .input('EquipmentId', s.Int, b.equipmentId)
        .input('SaltpanId', s.Int, b.saltpanId || null)
        .input('MaintenanceType', s.NVarChar(20), b.maintenanceType)
        .input('RequestDate', s.Date, b.requestDate)
        .input('IssueDescription', s.NVarChar(500), b.issueDescription)
        .input('AssignedTechnician', s.NVarChar(120), b.assignedTechnician || null)
        .input('RepairCost', s.Decimal(14, 2), b.repairCost)
        .input('DowntimeHours', s.Decimal(8, 2), b.downtimeHours)
        .input('CompletionDate', s.Date, b.completionDate || null)
        .input('Status', s.NVarChar(20), b.status)
        .input('ReportedBy', s.Int, req.user.userId)
        .input('Remarks', s.NVarChar(400), b.remarks || null)
        .query(`
          INSERT INTO dbo.MaintenanceLogs
            (EquipmentId, SaltpanId, MaintenanceType, RequestDate, IssueDescription, AssignedTechnician, RepairCost, DowntimeHours, CompletionDate, Status, ReportedBy, Remarks)
          OUTPUT INSERTED.*
          VALUES
            (@EquipmentId, @SaltpanId, @MaintenanceType, @RequestDate, @IssueDescription, @AssignedTechnician, @RepairCost, @DowntimeHours, @CompletionDate, @Status, @ReportedBy, @Remarks)
        `);

      const nextEqStatus = b.status === 'COMPLETED' ? 'WORKING' : 'UNDER_MAINTENANCE';
      await new s.Request(tx)
        .input('EquipmentId', s.Int, b.equipmentId)
        .input('Status', s.NVarChar(30), nextEqStatus)
        .query(`UPDATE dbo.Equipment SET Status = @Status, UpdatedAt = SYSUTCDATETIME() WHERE EquipmentId = @EquipmentId`);

      await logAudit({ transaction: tx, userId: req.user.userId, username: req.user.username, action: 'CREATE', module: 'MaintenanceLogs', recordId: ins.recordset[0].MaintenanceId, newValue: ins.recordset[0], ipAddress: req.clientIp });
      return ins.recordset[0];
    });
    res.status(201).json({ success: true, data: created });
  } catch (err) {
    next(err);
  }
}

async function updateMaintenanceLog(req, res, next) {
  try {
    const id = parseInt(req.params.id, 10);
    const b = req.body;
    const updated = await withTransaction(async (tx, s) => {
      const oldRes = await new s.Request(tx).input('Id', s.Int, id).query(`SELECT * FROM dbo.MaintenanceLogs WHERE MaintenanceId = @Id`);
      const prev = oldRes.recordset[0];
      if (!prev) throw new ApiError(404, 'Maintenance log not found');

      const upd = await new s.Request(tx)
        .input('Id', s.Int, id)
        .input('AssignedTechnician', s.NVarChar(120), b.assignedTechnician ?? prev.AssignedTechnician)
        .input('RepairCost', s.Decimal(14, 2), b.repairCost ?? prev.RepairCost)
        .input('DowntimeHours', s.Decimal(8, 2), b.downtimeHours ?? prev.DowntimeHours)
        .input('CompletionDate', s.Date, b.completionDate ?? prev.CompletionDate)
        .input('Status', s.NVarChar(20), b.status ?? prev.Status)
        .input('Remarks', s.NVarChar(400), b.remarks ?? prev.Remarks)
        .input('ApprovedBy', s.Int, b.status === 'COMPLETED' ? req.user.userId : prev.ApprovedBy)
        .query(`
          UPDATE dbo.MaintenanceLogs
          SET AssignedTechnician=@AssignedTechnician, RepairCost=@RepairCost, DowntimeHours=@DowntimeHours,
              CompletionDate=@CompletionDate, Status=@Status, Remarks=@Remarks, ApprovedBy=@ApprovedBy, UpdatedAt=SYSUTCDATETIME()
          OUTPUT INSERTED.*
          WHERE MaintenanceId = @Id
        `);

      const nextEqStatus = (b.status || prev.Status) === 'COMPLETED' ? 'WORKING' : 'UNDER_MAINTENANCE';
      await new s.Request(tx)
        .input('EquipmentId', s.Int, prev.EquipmentId)
        .input('Status', s.NVarChar(30), nextEqStatus)
        .query(`UPDATE dbo.Equipment SET Status = @Status, UpdatedAt = SYSUTCDATETIME() WHERE EquipmentId = @EquipmentId`);

      await logAudit({ transaction: tx, userId: req.user.userId, username: req.user.username, action: 'UPDATE', module: 'MaintenanceLogs', recordId: id, previousValue: prev, newValue: upd.recordset[0], ipAddress: req.clientIp });
      return upd.recordset[0];
    });
    res.json({ success: true, data: updated });
  } catch (err) {
    next(err);
  }
}

async function listBreakdowns(req, res, next) {
  try {
    const { page, limit, offset } = parsePagination(req.query);
    const panScope = getSaltpanScopeFilter(req.user, 'br.SaltpanId');
    const conds = [panScope.clause];
    const params = [
      { name: 'Offset', type: sql.Int, value: offset },
      { name: 'Limit', type: sql.Int, value: limit },
    ];
    if (req.query.status) {
      conds.push('br.Status = @Status');
      params.push({ name: 'Status', type: sql.NVarChar(20), value: req.query.status });
    }
    const whereSql = conds.join(' AND ');
    const countRes = await executeQuery(`SELECT COUNT(*) AS Total FROM dbo.BreakdownRecords br WHERE ${whereSql}`, params);
    const rowsRes = await executeQuery(
      `SELECT br.*, eq.EquipmentCode, eq.EquipmentName, eq.EquipmentType, s.PanNumber, s.PanName, u.FullName AS ReportedByName
       FROM dbo.BreakdownRecords br
       INNER JOIN dbo.Equipment eq ON eq.EquipmentId = br.EquipmentId
       LEFT JOIN dbo.Saltpans s ON s.SaltpanId = br.SaltpanId
       INNER JOIN dbo.Users u ON u.UserId = br.ReportedBy
       WHERE ${whereSql}
       ORDER BY br.BreakdownDate DESC, br.BreakdownId DESC
       OFFSET @Offset ROWS FETCH NEXT @Limit ROWS ONLY`,
      params
    );
    res.json(paginatedResponse(rowsRes.recordset, countRes.recordset[0].Total, page, limit));
  } catch (err) {
    next(err);
  }
}

async function createBreakdown(req, res, next) {
  try {
    const b = req.body;
    if (!b.saltpanId || !hasSaltpanAccess(req.user, b.saltpanId)) {
      throw new ApiError(403, 'A pan assigned to you is required for this breakdown report');
    }
    const created = await withTransaction(async (tx, s) => {
      const eqRes = await new s.Request(tx)
        .input('Id', s.Int, b.equipmentId)
        .query(`
          SELECT e.EquipmentCode, e.EquipmentName, e.SaltpanId, s.IsActive AS AssignedPanIsActive
          FROM dbo.Equipment e
          LEFT JOIN dbo.Saltpans s ON s.SaltpanId = e.SaltpanId
          WHERE e.EquipmentId = @Id
        `);
      if (!eqRes.recordset[0]) throw new ApiError(404, 'Equipment not found');
      if (eqRes.recordset[0].SaltpanId && eqRes.recordset[0].SaltpanIsActive
        && Number(eqRes.recordset[0].SaltpanId) !== Number(b.saltpanId)) {
        throw new ApiError(400, 'Selected pan does not match the equipment assignment');
      }

      const ins = await new s.Request(tx)
        .input('EquipmentId', s.Int, b.equipmentId)
        .input('SaltpanId', s.Int, b.saltpanId || null)
        .input('BreakdownDate', s.DateTime2(3), b.breakdownDate ? new Date(b.breakdownDate) : new Date())
        .input('ProblemDescription', s.NVarChar(500), b.problemDescription)
        .input('Severity', s.NVarChar(20), b.severity)
        .input('AssignedTechnician', s.NVarChar(120), b.assignedTechnician || null)
        .input('EstimatedDowntimeHours', s.Decimal(8, 2), b.estimatedDowntimeHours ?? null)
        .input('ActualDowntimeHours', s.Decimal(8, 2), b.actualDowntimeHours)
        .input('RepairCost', s.Decimal(14, 2), b.repairCost)
        .input('Status', s.NVarChar(20), b.status)
        .input('ReportedBy', s.Int, req.user.userId)
        .query(`
          INSERT INTO dbo.BreakdownRecords
            (EquipmentId, SaltpanId, BreakdownDate, ProblemDescription, Severity, AssignedTechnician, EstimatedDowntimeHours, ActualDowntimeHours, RepairCost, Status, ReportedBy)
          OUTPUT INSERTED.*
          VALUES
            (@EquipmentId, @SaltpanId, @BreakdownDate, @ProblemDescription, @Severity, @AssignedTechnician, @EstimatedDowntimeHours, @ActualDowntimeHours, @RepairCost, @Status, @ReportedBy)
        `);

      const nextEqStatus = b.status === 'RESOLVED' ? 'WORKING' : 'BREAKDOWN';
      await new s.Request(tx)
        .input('EquipmentId', s.Int, b.equipmentId)
        .input('Status', s.NVarChar(30), nextEqStatus)
        .query(`UPDATE dbo.Equipment SET Status = @Status, UpdatedAt = SYSUTCDATETIME() WHERE EquipmentId = @EquipmentId`);

      if (b.status !== 'RESOLVED') {
        const alertSaltpanId = ins.recordset[0].SaltpanId || eqRes.recordset[0].SaltpanId;
        const assignedSupervisors = alertSaltpanId
          ? await new s.Request(tx)
            .input('SaltpanId', s.Int, alertSaltpanId)
            .query(`
              SELECT DISTINCT u.UserId
              FROM dbo.UserSaltpanAssignments usa
              INNER JOIN dbo.Users u ON u.UserId = usa.UserId
              INNER JOIN dbo.Roles r ON r.RoleId = u.RoleId
              WHERE usa.SaltpanId = @SaltpanId AND usa.IsActive = 1
                AND u.IsActive = 1 AND r.RoleName = 'SUPERVISOR'
            `)
          : { recordset: [] };
        await createNotification({
          transaction: tx,
          roleTarget: 'MANAGER',
          title: `Machinery Breakdown (${eqRes.recordset[0].EquipmentCode})`,
          message: `${eqRes.recordset[0].EquipmentName}: ${b.problemDescription} [${b.severity}]`,
          notificationType: 'BREAKDOWN',
          relatedModule: 'BreakdownRecords',
          relatedRecordId: ins.recordset[0].BreakdownId,
        });
        await createNotification({
          transaction: tx,
          roleTarget: 'MD',
          title: `Machinery Breakdown (${eqRes.recordset[0].EquipmentCode})`,
          message: `${eqRes.recordset[0].EquipmentName}: ${b.problemDescription} [${b.severity}]`,
          notificationType: 'BREAKDOWN',
          relatedModule: 'BreakdownRecords',
          relatedRecordId: ins.recordset[0].BreakdownId,
        });
        for (const supervisor of assignedSupervisors.recordset) {
          await createNotification({
            transaction: tx,
            userId: supervisor.UserId,
            title: `Machinery Breakdown (${eqRes.recordset[0].EquipmentCode})`,
            message: `${eqRes.recordset[0].EquipmentName}: ${b.problemDescription} [${b.severity}]`,
            notificationType: 'BREAKDOWN',
            relatedModule: 'BreakdownRecords',
            relatedRecordId: ins.recordset[0].BreakdownId,
          });
        }
      }

      await logAudit({ transaction: tx, userId: req.user.userId, username: req.user.username, action: 'CREATE', module: 'BreakdownRecords', recordId: ins.recordset[0].BreakdownId, newValue: ins.recordset[0], ipAddress: req.clientIp });
      return ins.recordset[0];
    });
    res.status(201).json({ success: true, data: created });
  } catch (err) {
    next(err);
  }
}

async function updateBreakdown(req, res, next) {
  try {
    const id = parseInt(req.params.id, 10);
    const b = req.body;
    const updated = await withTransaction(async (tx, s) => {
      const oldRes = await new s.Request(tx).input('Id', s.Int, id).query(`SELECT * FROM dbo.BreakdownRecords WHERE BreakdownId = @Id`);
      const prev = oldRes.recordset[0];
      if (!prev) throw new ApiError(404, 'Breakdown record not found');

      const upd = await new s.Request(tx)
        .input('Id', s.Int, id)
        .input('AssignedTechnician', s.NVarChar(120), b.assignedTechnician ?? prev.AssignedTechnician)
        .input('ActualDowntimeHours', s.Decimal(8, 2), b.actualDowntimeHours ?? prev.ActualDowntimeHours)
        .input('RepairCost', s.Decimal(14, 2), b.repairCost ?? prev.RepairCost)
        .input('CompletionDate', s.DateTime2(3), b.completionDate ? new Date(b.completionDate) : (b.status === 'RESOLVED' ? new Date() : prev.CompletionDate))
        .input('ResolutionNotes', s.NVarChar(500), b.resolutionNotes ?? prev.ResolutionNotes)
        .input('Status', s.NVarChar(20), b.status ?? prev.Status)
        .query(`
          UPDATE dbo.BreakdownRecords
          SET AssignedTechnician=@AssignedTechnician, ActualDowntimeHours=@ActualDowntimeHours,
              RepairCost=@RepairCost, CompletionDate=@CompletionDate, ResolutionNotes=@ResolutionNotes,
              Status=@Status, UpdatedAt=SYSUTCDATETIME()
          OUTPUT INSERTED.*
          WHERE BreakdownId = @Id
        `);

      const nextEqStatus = (b.status || prev.Status) === 'RESOLVED' ? 'WORKING' : 'BREAKDOWN';
      await new s.Request(tx)
        .input('EquipmentId', s.Int, prev.EquipmentId)
        .input('Status', s.NVarChar(30), nextEqStatus)
        .query(`UPDATE dbo.Equipment SET Status = @Status, UpdatedAt = SYSUTCDATETIME() WHERE EquipmentId = @EquipmentId`);

      await logAudit({ transaction: tx, userId: req.user.userId, username: req.user.username, action: 'UPDATE', module: 'BreakdownRecords', recordId: id, previousValue: prev, newValue: upd.recordset[0], ipAddress: req.clientIp });
      return upd.recordset[0];
    });
    res.json({ success: true, data: updated });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  listMaintenanceLogs,
  createMaintenanceLog,
  updateMaintenanceLog,
  listBreakdowns,
  createBreakdown,
  updateBreakdown,
};
