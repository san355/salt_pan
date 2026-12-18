const { executeQuery, withTransaction, sql } = require('../config/db');
const ApiError = require('../utils/apiError');
const { logAudit } = require('../utils/auditLogger');
const { createNotification } = require('../utils/notificationHelper');
const { parsePagination, paginatedResponse } = require('../utils/queryPagination');
const { getSaltpanScopeFilter, hasSaltpanAccess } = require('../middleware/rbac');
const {
  addDaysIso,
  computeMachineMaintenanceState,
  syncMachineMaintenanceAndSubstituteAlerts,
} = require('../services/machineAlertService');

function formatMachineTypeSlug(machineType) {
  return String(machineType || 'general')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '') || 'general';
}

async function generateNextSbmCode(tx, s, yearValue, machineType = 'general') {
  const year = parseInt(yearValue, 10) || new Date().getFullYear();
  const typeSlug = formatMachineTypeSlug(machineType);
  const prefix = `SBM(${year}/${typeSlug}/`;
  const req = tx ? new s.Request(tx) : null;
  const rows = req
    ? (await req.input('Pattern', s.NVarChar(60), `${prefix}%`).query(`SELECT MachineCode FROM dbo.Machines WHERE LOWER(MachineCode) LIKE LOWER(@Pattern)`)).recordset
    : (await executeQuery(`SELECT MachineCode FROM dbo.Machines WHERE LOWER(MachineCode) LIKE LOWER(@Pattern)`, [{ name: 'Pattern', type: sql.NVarChar(60), value: `${prefix}%` }])).recordset;

  let maxNum = 0;
  const re = /^SBM\(\d{4}\/[a-z0-9_-]+\/(\d+)\)$/i;
  for (const r of rows) {
    const m = String(r.MachineCode || '').trim().match(re);
    if (m) {
      const n = parseInt(m[1], 10);
      if (n > maxNum) maxNum = n;
    }
  }
  return `SBM(${year}/${typeSlug}/${String(maxNum + 1).padStart(3, '0')})`;
}

function normalizeSbmCode(rawCode) {
  const trimmed = String(rawCode || '').trim();
  if (!trimmed) return null;
  const mTyped = trimmed.match(/^SBM\((\d{4})\/([A-Za-z0-9_-]+)\/(\d+)\)$/i);
  if (mTyped) {
    const slug = formatMachineTypeSlug(mTyped[2]);
    return `SBM(${mTyped[1]}/${slug}/${mTyped[3].padStart(3, '0')})`;
  }
  const mLegacy = trimmed.match(/^SBM\((\d{4})\/(\d+)\)$/i);
  if (mLegacy) {
    return `SBM(${mLegacy[1]}/${mLegacy[2].padStart(3, '0')})`;
  }
  throw new ApiError(400, 'Machine code must follow format SBM(year/type/001), e.g. SBM(2026/pump/001)');
}

async function syncRepairCostToExpenseRegister({
  tx,
  s,
  repairCost,
  expenseDate,
  saltpanId,
  vendorName,
  referenceNumber,
  description,
  remarks,
  userId,
  autoApprove,
}) {
  const amount = Number(repairCost || 0);
  if (!(amount > 0)) return null;

  const existingRes = await new s.Request(tx)
    .input('ReferenceNumber', s.NVarChar(80), referenceNumber)
    .query(`SELECT TOP 1 ExpenseId FROM dbo.ExpenseRegister WHERE ReferenceNumber = @ReferenceNumber`);

  const expDate = expenseDate ? new Date(expenseDate) : new Date();

  if (existingRes.recordset[0]) {
    const expenseId = existingRes.recordset[0].ExpenseId;
    const upd = await new s.Request(tx)
      .input('ExpenseId', s.Int, expenseId)
      .input('ExpenseDate', s.Date, expDate)
      .input('SaltpanId', s.Int, saltpanId || null)
      .input('Description', s.NVarChar(400), description)
      .input('Amount', s.Decimal(16, 2), amount)
      .input('VendorName', s.NVarChar(120), vendorName || null)
      .input('Remarks', s.NVarChar(400), remarks || null)
      .input('Status', s.NVarChar(30), autoApprove ? 'APPROVED' : 'SUBMITTED')
      .input('ApprovedBy', s.Int, autoApprove ? userId : null)
      .input('ApprovedAt', s.DateTime2(3), autoApprove ? new Date() : null)
      .query(`
        UPDATE dbo.ExpenseRegister
        SET ExpenseDate = @ExpenseDate,
            SaltpanId = @SaltpanId,
            Description = @Description,
            Amount = @Amount,
            VendorName = @VendorName,
            Remarks = @Remarks,
            Status = CASE WHEN Status = 'APPROVED' THEN 'APPROVED' ELSE @Status END,
            ApprovedBy = COALESCE(ApprovedBy, @ApprovedBy),
            ApprovedAt = COALESCE(ApprovedAt, @ApprovedAt),
            UpdatedAt = SYSUTCDATETIME()
        OUTPUT INSERTED.*
        WHERE ExpenseId = @ExpenseId
      `);
    return upd.recordset[0];
  }

  const catRes = await new s.Request(tx).query(`
    SELECT TOP 1 CategoryId
    FROM dbo.ExpenseCategories
    WHERE IsActive = 1
    ORDER BY
      CASE
        WHEN CategoryCode LIKE '%MAINT%' OR CategoryName LIKE '%Maint%' OR CategoryName LIKE '%Machin%' OR CategoryName LIKE '%Repair%' THEN 0
        WHEN IsProductionExpense = 1 THEN 1
        ELSE 2
      END,
      CategoryId ASC
  `);
  const categoryId = catRes.recordset[0]?.CategoryId;
  if (!categoryId) return null;

  const seqRes = await new s.Request(tx).query(`SELECT ISNULL(MAX(ExpenseId), 0) + 1 AS NextId FROM dbo.ExpenseRegister`);
  const nextNum = String(seqRes.recordset[0].NextId).padStart(4, '0');
  const year = expDate.getFullYear();
  const expenseNumber = `EXP-${year}-${nextNum}`;
  const status = autoApprove ? 'APPROVED' : 'SUBMITTED';

  const ins = await new s.Request(tx)
    .input('ExpenseNumber', s.NVarChar(40), expenseNumber)
    .input('ExpenseDate', s.Date, expDate)
    .input('CategoryId', s.Int, categoryId)
    .input('SaltpanId', s.Int, saltpanId || null)
    .input('Description', s.NVarChar(400), description)
    .input('Amount', s.Decimal(16, 2), amount)
    .input('PaymentMethod', s.NVarChar(30), 'BANK_TRANSFER')
    .input('ReferenceNumber', s.NVarChar(80), referenceNumber)
    .input('VendorName', s.NVarChar(120), vendorName || null)
    .input('EnteredBy', s.Int, userId)
    .input('ApprovedBy', s.Int, autoApprove ? userId : null)
    .input('ApprovedAt', s.DateTime2(3), autoApprove ? new Date() : null)
    .input('Status', s.NVarChar(30), status)
    .input('Remarks', s.NVarChar(400), remarks || null)
    .query(`
      INSERT INTO dbo.ExpenseRegister
        (ExpenseNumber, ExpenseDate, CategoryId, SaltpanId, Description, Amount, PaymentMethod, ReferenceNumber, VendorName, EnteredBy, ApprovedBy, ApprovedAt, Status, Remarks)
      OUTPUT INSERTED.*
      VALUES
        (@ExpenseNumber, @ExpenseDate, @CategoryId, @SaltpanId, @Description, @Amount, @PaymentMethod, @ReferenceNumber, @VendorName, @EnteredBy, @ApprovedBy, @ApprovedAt, @Status, @Remarks)
    `);
  const exp = ins.recordset[0];

  if (!autoApprove && exp) {
    const appIns = await new s.Request(tx)
      .input('RecordId', s.Int, exp.ExpenseId)
      .input('SaltpanId', s.Int, saltpanId || null)
      .input('SubmittedBy', s.Int, userId)
      .query(`
        INSERT INTO dbo.Approvals (ModuleName, RecordId, SaltpanId, SubmittedBy, CurrentStatus)
        OUTPUT INSERTED.ApprovalId
        VALUES ('ExpenseRegister', @RecordId, @SaltpanId, @SubmittedBy, 'SUBMITTED')
      `);
    await new s.Request(tx)
      .input('ApprovalId', s.Int, appIns.recordset[0].ApprovalId)
      .input('ActionBy', s.Int, userId)
      .query(`INSERT INTO dbo.ApprovalHistory (ApprovalId, Action, FromStatus, ToStatus, ActionBy, Comments) VALUES (@ApprovalId, 'SUBMITTED', 'DRAFT', 'SUBMITTED', @ActionBy, 'Machinery repair expense submitted')`);

    for (const roleTarget of ['MANAGER', 'MD', 'PA']) {
      await createNotification({
        transaction: tx,
        roleTarget,
        title: `Machinery Repair Expense (${expenseNumber})`,
        message: `${description} — ₹${amount.toLocaleString('en-IN')} added to Expenses & Accounts for verification.`,
        notificationType: 'PENDING_VERIFICATION',
        relatedModule: 'ExpenseRegister',
        relatedRecordId: exp.ExpenseId,
      });
    }
  }
  return exp;
}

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

      const dupMaint = await new s.Request(tx)
        .input('EquipmentId', s.Int, b.equipmentId)
        .input('RequestDate', s.Date, b.requestDate)
        .input('IssueDescription', s.NVarChar(500), String(b.issueDescription || '').trim().toLowerCase())
        .query(`
          SELECT TOP 1 MaintenanceId FROM dbo.MaintenanceLogs
          WHERE EquipmentId = @EquipmentId AND RequestDate = @RequestDate
            AND LOWER(LTRIM(RTRIM(IssueDescription))) = @IssueDescription
            AND Status <> 'COMPLETED'
        `);
      if (dupMaint.recordset[0]) {
        throw new ApiError(409, `Duplicate entry blocked: Maintenance request already exists for this equipment on ${b.requestDate}`);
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

      if (Number(b.repairCost || 0) > 0) {
        const eqInfo = await new s.Request(tx).input('EqId', s.Int, b.equipmentId).query(`SELECT EquipmentName, EquipmentCode FROM dbo.Equipment WHERE EquipmentId = @EqId`);
        const eqLabel = eqInfo.recordset[0] ? `${eqInfo.recordset[0].EquipmentName} (${eqInfo.recordset[0].EquipmentCode})` : `Equipment #${b.equipmentId}`;
        await syncRepairCostToExpenseRegister({
          tx,
          s,
          repairCost: b.repairCost,
          expenseDate: b.completionDate || b.requestDate,
          saltpanId: b.saltpanId || null,
          vendorName: b.assignedTechnician || null,
          referenceNumber: `MAINT-${ins.recordset[0].MaintenanceId}`,
          description: `Machinery Maintenance Repair: ${eqLabel} — ${b.issueDescription}`,
          remarks: b.remarks || null,
          userId: req.user.userId,
          autoApprove: req.user.role !== 'SUPERVISOR',
        });
      }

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

      const updatedMaint = upd.recordset[0];
      const finalStatus = b.status || prev.Status;
      const eqInfo = await new s.Request(tx).input('EqId', s.Int, prev.EquipmentId).query(`SELECT EquipmentName, EquipmentCode FROM dbo.Equipment WHERE EquipmentId = @EqId`);
      const eqRow = eqInfo.recordset[0];
      const eqLabel = eqRow ? `${eqRow.EquipmentName} (${eqRow.EquipmentCode})` : `Equipment #${prev.EquipmentId}`;

      if (finalStatus === 'COMPLETED' && eqRow?.EquipmentCode) {
        const maintDate = updatedMaint.CompletionDate || new Date().toISOString().slice(0, 10);
        const mLookup = await new s.Request(tx)
          .input('MachineCode', s.NVarChar(40), eqRow.EquipmentCode)
          .query(`SELECT TOP 1 * FROM dbo.Machines WHERE IsActive = 1 AND MachineCode = @MachineCode`);
        const mach = mLookup.recordset[0];
        if (mach) {
          const nextDue = mach.MaintenanceIntervalDays > 0 ? addDaysIso(maintDate, mach.MaintenanceIntervalDays) : null;
          await new s.Request(tx)
            .input('MachineId', s.Int, mach.MachineId)
            .input('LastMaint', s.Date, maintDate)
            .input('NextDue', s.Date, nextDue)
            .input('ByUser', s.Int, req.user.userId)
            .query(`
              UPDATE dbo.Machines
              SET LastMaintenanceDate = @LastMaint,
                  NextMaintenanceDueDate = @NextDue,
                  OperatingHoursSinceMaint = 0,
                  MaintenanceStatus = 'UP_TO_DATE',
                  LastMaintainedBy = @ByUser,
                  LastMaintainedAt = SYSUTCDATETIME(),
                  UpdatedAt = SYSUTCDATETIME()
              WHERE MachineId = @MachineId
            `);
          for (const roleTarget of ['SUPERVISOR', 'MANAGER', 'MD']) {
            await createNotification({
              transaction: tx,
              roleTarget,
              title: `Machine Maintained: ${mach.MachineName} (${mach.MachineCode})`,
              message: `${mach.MachineName} (${mach.MachineCode}) maintenance completed on ${String(maintDate).slice(0, 10)}. Status updated for all.${nextDue ? ` Next due: ${nextDue}.` : ''}`,
              notificationType: 'ALERT',
              relatedModule: 'MachinesMaintained',
              relatedRecordId: mach.MachineId,
            });
          }
        }
      }

      if (Number(updatedMaint.RepairCost || 0) > 0) {
        await syncRepairCostToExpenseRegister({
          tx,
          s,
          repairCost: updatedMaint.RepairCost,
          expenseDate: updatedMaint.CompletionDate || updatedMaint.RequestDate,
          saltpanId: updatedMaint.SaltpanId || null,
          vendorName: updatedMaint.AssignedTechnician || null,
          referenceNumber: `MAINT-${id}`,
          description: `Machinery Maintenance Repair: ${eqLabel} — ${prev.IssueDescription}`,
          remarks: updatedMaint.Remarks || null,
          userId: req.user.userId,
          autoApprove: req.user.role !== 'SUPERVISOR',
        });
      }

      await logAudit({ transaction: tx, userId: req.user.userId, username: req.user.username, action: 'UPDATE', module: 'MaintenanceLogs', recordId: id, previousValue: prev, newValue: updatedMaint, ipAddress: req.clientIp });
      return updatedMaint;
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

      const bdDate = b.breakdownDate ? new Date(b.breakdownDate) : new Date();
      const dupBd = await new s.Request(tx)
        .input('EquipmentId', s.Int, b.equipmentId)
        .input('BdDay', s.Date, bdDate.toISOString().slice(0, 10))
        .input('ProblemDescription', s.NVarChar(500), String(b.problemDescription || '').trim().toLowerCase())
        .query(`
          SELECT TOP 1 BreakdownId FROM dbo.BreakdownRecords
          WHERE EquipmentId = @EquipmentId
            AND CAST(BreakdownDate AS DATE) = @BdDay
            AND LOWER(LTRIM(RTRIM(ProblemDescription))) = @ProblemDescription
            AND Status <> 'RESOLVED'
        `);
      if (dupBd.recordset[0]) {
        throw new ApiError(409, 'Duplicate entry blocked: This breakdown has already been reported today');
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

      if (Number(b.repairCost || 0) > 0) {
        const eqLabel = `${eqRes.recordset[0].EquipmentName} (${eqRes.recordset[0].EquipmentCode})`;
        await syncRepairCostToExpenseRegister({
          tx,
          s,
          repairCost: b.repairCost,
          expenseDate: b.breakdownDate,
          saltpanId: b.saltpanId || eqRes.recordset[0].SaltpanId || null,
          vendorName: b.assignedTechnician || null,
          referenceNumber: `BD-${ins.recordset[0].BreakdownId}`,
          description: `Machinery Breakdown Repair: ${eqLabel} — ${b.problemDescription}`,
          remarks: null,
          userId: req.user.userId,
          autoApprove: req.user.role !== 'SUPERVISOR',
        });
      }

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
        for (const roleTarget of ['MANAGER', 'MD', 'PA']) {
          await createNotification({
            transaction: tx,
            roleTarget,
            title: `Machinery Breakdown (${eqRes.recordset[0].EquipmentCode})`,
            message: `${eqRes.recordset[0].EquipmentName}: ${b.problemDescription} [${b.severity}]`,
            notificationType: 'BREAKDOWN',
            relatedModule: 'BreakdownRecords',
            relatedRecordId: ins.recordset[0].BreakdownId,
          });
        }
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

      const updatedBd = upd.recordset[0];
      if (Number(updatedBd.RepairCost || 0) > 0) {
        const eqInfo = await new s.Request(tx).input('EqId', s.Int, prev.EquipmentId).query(`SELECT EquipmentName, EquipmentCode FROM dbo.Equipment WHERE EquipmentId = @EqId`);
        const eqLabel = eqInfo.recordset[0] ? `${eqInfo.recordset[0].EquipmentName} (${eqInfo.recordset[0].EquipmentCode})` : `Equipment #${prev.EquipmentId}`;
        await syncRepairCostToExpenseRegister({
          tx,
          s,
          repairCost: updatedBd.RepairCost,
          expenseDate: updatedBd.CompletionDate || updatedBd.BreakdownDate,
          saltpanId: updatedBd.SaltpanId || null,
          vendorName: updatedBd.AssignedTechnician || null,
          referenceNumber: `BD-${id}`,
          description: `Machinery Breakdown Repair: ${eqLabel} — ${prev.ProblemDescription}`,
          remarks: updatedBd.ResolutionNotes || null,
          userId: req.user.userId,
          autoApprove: req.user.role !== 'SUPERVISOR',
        });
      }

      await logAudit({ transaction: tx, userId: req.user.userId, username: req.user.username, action: 'UPDATE', module: 'BreakdownRecords', recordId: id, previousValue: prev, newValue: updatedBd, ipAddress: req.clientIp });
      return updatedBd;
    });
    res.json({ success: true, data: updated });
  } catch (err) {
    next(err);
  }
}

async function listMachines(req, res, next) {
  try {
    await syncMachineMaintenanceAndSubstituteAlerts().catch((err) => {
      console.error('[Machine Alert Sync Warning]', err.message);
    });

    const [rowsRes, typesRes] = await Promise.all([
      executeQuery(`
        SELECT
          m.MachineId,
          m.MachineCode,
          m.MachineName,
          m.MachineType,
          m.Location,
          m.TotalCount,
          m.PurchaseDate,
          m.PurchaseCost,
          m.PurchasedFrom,
          m.MaintenanceIntervalHours,
          m.MaintenanceIntervalDays,
          m.LastMaintenanceDate,
          m.NextMaintenanceDueDate,
          m.OperatingHoursSinceMaint,
          m.MaintenanceStatus,
          m.LastMaintainedAt,
          lmu.FullName AS LastMaintainedByName,
          m.Remarks,
          m.IsActive,
          m.CreatedAt,
          cu.FullName AS CreatedByName,
          latest.StatusLogId AS LatestStatusLogId,
          latest.EntryDate AS LatestEntryDate,
          ISNULL(latest.InUseCount, 0) AS LatestInUseCount,
          ISNULL(latest.NotInUseCount, 0) AS LatestNotInUseCount,
          ISNULL(latest.IssueNotWorkingCount, 0) AS LatestIssueNotWorkingCount,
          latest.IssueDetails AS LatestIssueDetails,
          ISNULL(latest.GivenForRepairCount, 0) AS LatestGivenForRepairCount,
          ISNULL(latest.RepairCost, 0) AS LatestRepairCost,
          latest.VendorOrTechnician AS LatestVendorOrTechnician,
          ISNULL(latest.RepairStatus, 'NONE') AS LatestRepairStatus,
          latest.ExpectedReturnDate AS LatestExpectedReturnDate,
          latest.Remarks AS LatestLogRemarks,
          latest.EnteredByName AS LatestEnteredByName,
          latest.PanNumber AS LatestPanNumber,
          ISNULL(agg.CumulativeRepairCost, 0) AS CumulativeRepairCost,
          ISNULL(agg.LogCount, 0) AS LogCount
        FROM dbo.Machines m
        LEFT JOIN dbo.Users cu ON cu.UserId = m.CreatedBy
        LEFT JOIN dbo.Users lmu ON lmu.UserId = m.LastMaintainedBy
        OUTER APPLY (
          SELECT TOP 1
            l.*,
            u.FullName AS EnteredByName,
            s.PanNumber
          FROM dbo.MachineDailyStatusLogs l
          LEFT JOIN dbo.Users u ON u.UserId = l.EnteredBy
          LEFT JOIN dbo.Saltpans s ON s.SaltpanId = l.SaltpanId
          WHERE l.MachineId = m.MachineId
          ORDER BY l.EntryDate DESC, l.StatusLogId DESC
        ) latest
        OUTER APPLY (
          SELECT
            ISNULL(SUM(l2.RepairCost), 0) AS CumulativeRepairCost,
            COUNT(*) AS LogCount
          FROM dbo.MachineDailyStatusLogs l2
          WHERE l2.MachineId = m.MachineId
        ) agg
        WHERE m.IsActive = 1
        ORDER BY m.MachineId DESC
      `),
      executeQuery(`
        SELECT mt.*,
               cu.FullName AS CreatedByName,
               (SELECT COUNT(*)
                FROM dbo.Machines m
                WHERE m.IsActive = 1
                  AND (UPPER(m.MachineType) = UPPER(mt.TypeCode)
                       OR LOWER(m.MachineName) LIKE '%' + LOWER(mt.TypeName) + '%')) AS MachineCount
        FROM dbo.MachineTypes mt
        LEFT JOIN dbo.Users cu ON cu.UserId = mt.CreatedBy
        WHERE mt.IsActive = 1
        ORDER BY mt.TypeName ASC
      `),
    ]);

    const rows = rowsRes.recordset;
    const machineTypes = typesRes.recordset;
    const summary = rows.reduce(
      (acc, r) => {
        acc.totalMachineTypes += 1;
        acc.totalFixedCount += Number(r.TotalCount || 0);
        acc.totalInUse += Number(r.LatestInUseCount || 0);
        acc.totalNotInUse += Number(r.LatestNotInUseCount || 0);
        acc.totalIssueNotWorking += Number(r.LatestIssueNotWorkingCount || 0);
        acc.totalGivenForRepair += Number(r.LatestGivenForRepairCount || 0);
        acc.totalRepairCost += Number(r.CumulativeRepairCost || 0);
        if (r.MaintenanceStatus === 'DUE_SOON') acc.dueMaintenanceCount += 1;
        if (r.MaintenanceStatus === 'OVERDUE') acc.overdueMaintenanceCount += 1;
        return acc;
      },
      {
        totalMachineTypes: 0,
        totalFixedCount: 0,
        totalInUse: 0,
        totalNotInUse: 0,
        totalIssueNotWorking: 0,
        totalGivenForRepair: 0,
        totalRepairCost: 0,
        dueMaintenanceCount: 0,
        overdueMaintenanceCount: 0,
        zeroSubstituteTypeCount: machineTypes.filter((t) => Number(t.SubstituteCount || 0) === 0).length,
      }
    );

    res.json({ success: true, data: rows, machineTypes, summary });
  } catch (err) {
    next(err);
  }
}

async function getNextMachineCode(req, res, next) {
  try {
    const year = parseInt(req.query.year, 10) || new Date().getFullYear();
    const machineType = (req.query.machineType || 'general').trim();
    const machineCode = await generateNextSbmCode(null, sql, year, machineType);
    res.json({ success: true, data: { year, machineType, machineCode } });
  } catch (err) {
    next(err);
  }
}

async function createMachine(req, res, next) {
  try {
    const b = req.body;
    const purchaseYear = b.purchaseDate
      ? new Date(b.purchaseDate).getFullYear()
      : new Date().getFullYear();

    const created = await withTransaction(async (tx, s) => {
      // Resolve MachineType first so machine code counter tracks per type
      let resolvedType = (b.machineType || '').trim().toUpperCase();
      if (!resolvedType || resolvedType === 'GENERAL') {
        const mtRes = await new s.Request(tx).query(`SELECT TypeCode, TypeName FROM dbo.MachineTypes WHERE IsActive = 1`);
        const lowerName = b.machineName.toLowerCase();
        const match = mtRes.recordset.find((t) => lowerName.includes(t.TypeName.toLowerCase()) || lowerName.includes(t.TypeCode.toLowerCase()));
        resolvedType = match ? match.TypeCode : 'GENERAL';
      }

      const normalized = normalizeSbmCode(b.machineCode);
      const finalCode = normalized || (await generateNextSbmCode(tx, s, purchaseYear, resolvedType));

      const dupCode = await new s.Request(tx)
        .input('MachineCode', s.NVarChar(60), finalCode)
        .query(`SELECT MachineId FROM dbo.Machines WHERE IsActive = 1 AND LOWER(MachineCode) = LOWER(@MachineCode)`);
      if (dupCode.recordset.length > 0) {
        throw new ApiError(409, `Duplicate entry blocked: Machine code "${finalCode}" already exists`);
      }

      const supplier = (b.purchasedFrom || 'Master Entry').trim();
      const dupMachine = await new s.Request(tx)
        .input('MachineName', s.NVarChar(150), b.machineName.trim().toLowerCase())
        .input('PurchaseDate', s.Date, b.purchaseDate)
        .input('PurchasedFrom', s.NVarChar(150), supplier.toLowerCase())
        .input('PurchaseCost', s.Decimal(14, 2), Number(b.purchaseCost || 0))
        .query(`
          SELECT TOP 1 MachineId FROM dbo.Machines
          WHERE IsActive = 1
            AND LOWER(LTRIM(RTRIM(MachineName))) = @MachineName
            AND PurchaseDate = @PurchaseDate
            AND LOWER(LTRIM(RTRIM(ISNULL(PurchasedFrom, '')))) = @PurchasedFrom
            AND PurchaseCost = @PurchaseCost
        `);
      if (dupMachine.recordset[0]) {
        throw new ApiError(409, `Duplicate entry blocked: Identical machine "${b.machineName}" purchase already exists`);
      }

      const effectiveLastMaintDate = b.lastMaintenanceDate || b.purchaseDate || new Date().toISOString().slice(0, 10);
      const explicitNextMaint = b.nextMaintenanceDate ? String(b.nextMaintenanceDate).slice(0, 10) : null;
      let intervalDays = Number(b.maintenanceIntervalDays || 0);
      if (intervalDays === 0 && explicitNextMaint && effectiveLastMaintDate) {
        const diff = Math.round(
          (new Date(`${explicitNextMaint}T00:00:00Z`).getTime() - new Date(`${String(effectiveLastMaintDate).slice(0, 10)}T00:00:00Z`).getTime()) / 86400000
        );
        if (diff > 0) intervalDays = diff;
      }
      const maintState = computeMachineMaintenanceState({
        PurchaseDate: b.purchaseDate,
        LastMaintenanceDate: effectiveLastMaintDate,
        NextMaintenanceDueDate: explicitNextMaint,
        MaintenanceIntervalDays: intervalDays,
        MaintenanceIntervalHours: Number(b.maintenanceIntervalHours || 0),
        OperatingHoursSinceMaint: 0,
      });

      const ins = await new s.Request(tx)
        .input('MachineCode', s.NVarChar(60), finalCode)
        .input('MachineName', s.NVarChar(150), b.machineName.trim())
        .input('MachineType', s.NVarChar(60), resolvedType)
        .input('Location', s.NVarChar(150), b.location || null)
        .input('TotalCount', s.Int, Number(b.totalCount || 1))
        .input('PurchaseDate', s.Date, b.purchaseDate)
        .input('PurchaseCost', s.Decimal(14, 2), Number(b.purchaseCost || 0))
        .input('PurchasedFrom', s.NVarChar(150), supplier)
        .input('MaintenanceIntervalHours', s.Int, Number(b.maintenanceIntervalHours || 0))
        .input('MaintenanceIntervalDays', s.Int, intervalDays)
        .input('LastMaintenanceDate', s.Date, effectiveLastMaintDate)
        .input('NextMaintenanceDueDate', s.Date, explicitNextMaint || maintState.nextDueDate)
        .input('MaintenanceStatus', s.NVarChar(30), maintState.maintenanceStatus)
        .input('Remarks', s.NVarChar(400), b.remarks || null)
        .input('CreatedBy', s.Int, req.user.userId)
        .query(`
          INSERT INTO dbo.Machines
            (MachineCode, MachineName, MachineType, Location, TotalCount,
             PurchaseDate, PurchaseCost, PurchasedFrom,
             MaintenanceIntervalHours, MaintenanceIntervalDays, LastMaintenanceDate,
             NextMaintenanceDueDate, MaintenanceStatus, Remarks, CreatedBy)
          OUTPUT INSERTED.*
          VALUES
            (@MachineCode, @MachineName, @MachineType, @Location, @TotalCount,
             @PurchaseDate, @PurchaseCost, @PurchasedFrom,
             @MaintenanceIntervalHours, @MaintenanceIntervalDays, @LastMaintenanceDate,
             @NextMaintenanceDueDate, @MaintenanceStatus, @Remarks, @CreatedBy)
        `);
      const createdMachine = ins.recordset[0];

      // If initial Maintenance Cost > 0 was entered in Master Form, record status log & sync into Expenses & Accounts
      const initMaintCost = Number(b.maintenanceCost || 0);
      if (initMaintCost > 0) {
        const maintDateStr = b.lastMaintenanceDate || b.purchaseDate || new Date().toISOString().slice(0, 10);
        const logIns = await new s.Request(tx)
          .input('MachineId', s.Int, createdMachine.MachineId)
          .input('EntryDate', s.Date, maintDateStr)
          .input('InUseCount', s.Int, Number(createdMachine.TotalCount || 1))
          .input('RepairCost', s.Decimal(14, 2), initMaintCost)
          .input('Vendor', s.NVarChar(150), supplier)
          .input('Remarks', s.NVarChar(500), `Initial maintenance cost on Master entry (${finalCode})`)
          .input('EnteredBy', s.Int, req.user.userId)
          .query(`
            INSERT INTO dbo.MachineDailyStatusLogs
              (MachineId, EntryDate, InUseCount, NotInUseCount, IssueNotWorkingCount, GivenForRepairCount,
               RepairCost, VendorOrTechnician, RepairStatus, Remarks, EnteredBy)
            OUTPUT INSERTED.StatusLogId
            VALUES
              (@MachineId, @EntryDate, @InUseCount, 0, 0, 0,
               @RepairCost, @Vendor, 'COMPLETED', @Remarks, @EnteredBy)
          `);
        await syncRepairCostToExpenseRegister({
          tx,
          s,
          repairCost: initMaintCost,
          expenseDate: maintDateStr,
          saltpanId: null,
          vendorName: supplier,
          referenceNumber: `MCH-INIT-${createdMachine.MachineId}`,
          description: `Machinery Maintenance Cost: ${createdMachine.MachineName} (${finalCode})`,
          remarks: `Master Form entry (Log #${logIns.recordset[0].StatusLogId})`,
          userId: req.user.userId,
          autoApprove: ['MANAGER', 'MD', 'ADMIN'].includes(req.user.role),
        });
      }

      // Sync to Equipment Master so it also appears in Equipment Master, Maintenance & Breakdown dropdowns
      const eqType = ['PUMP', 'MOTOR', 'PIPELINE', 'VALVE', 'OTHER'].includes(resolvedType) ? resolvedType : 'OTHER';
      await new s.Request(tx)
        .input('EquipmentCode', s.NVarChar(30), finalCode.slice(0, 30))
        .input('EquipmentType', s.NVarChar(30), eqType)
        .input('EquipmentName', s.NVarChar(120), b.machineName.trim().slice(0, 120))
        .input('Location', s.NVarChar(150), (b.location && b.location.trim()) || 'General')
        .input('InstallationDate', s.Date, b.purchaseDate)
        .query(`
          IF NOT EXISTS (SELECT 1 FROM dbo.Equipment WHERE EquipmentCode = @EquipmentCode)
          INSERT INTO dbo.Equipment (EquipmentCode, EquipmentType, EquipmentName, Location, InstallationDate, Status, IsActive)
          VALUES (@EquipmentCode, @EquipmentType, @EquipmentName, @Location, @InstallationDate, 'WORKING', 1);
        `);

      await logAudit({
        transaction: tx,
        userId: req.user.userId,
        username: req.user.username,
        action: 'CREATE',
        module: 'Machines',
        recordId: ins.recordset[0].MachineId,
        newValue: ins.recordset[0],
        ipAddress: req.clientIp,
      });

      return ins.recordset[0];
    });

    await syncMachineMaintenanceAndSubstituteAlerts().catch(() => {});
    res.status(201).json({ success: true, data: created });
  } catch (err) {
    next(err);
  }
}

async function markMachineMaintained(req, res, next) {
  try {
    const id = parseInt(req.params.id, 10);
    const {
      maintainedDate,
      nextMaintenanceDate = null,
      repairCost = 0,
      assignedTechnician = null,
      remarks = null,
    } = req.body;
    const doneDate = maintainedDate ? String(maintainedDate).slice(0, 10) : new Date().toISOString().slice(0, 10);
    const explicitNextMaint = nextMaintenanceDate ? String(nextMaintenanceDate).slice(0, 10) : null;

    const updated = await withTransaction(async (tx, s) => {
      const mRes = await new s.Request(tx)
        .input('Id', s.Int, id)
        .query(`SELECT * FROM dbo.Machines WITH (UPDLOCK) WHERE MachineId = @Id AND IsActive = 1`);
      const prev = mRes.recordset[0];
      if (!prev) throw new ApiError(404, 'Machine not found');

      let intervalDays = Number(prev.MaintenanceIntervalDays || 0);
      if (explicitNextMaint) {
        const diff = Math.round(
          (new Date(`${explicitNextMaint}T00:00:00Z`).getTime() - new Date(`${doneDate}T00:00:00Z`).getTime()) / 86400000
        );
        if (diff > 0) intervalDays = diff;
      }

      const nextDue = explicitNextMaint || (intervalDays > 0 ? addDaysIso(doneDate, intervalDays) : null);
      const maintState = computeMachineMaintenanceState({
        PurchaseDate: prev.PurchaseDate,
        LastMaintenanceDate: doneDate,
        NextMaintenanceDueDate: nextDue,
        MaintenanceIntervalDays: intervalDays,
        MaintenanceIntervalHours: Number(prev.MaintenanceIntervalHours || 0),
        OperatingHoursSinceMaint: 0,
      });

      const upd = await new s.Request(tx)
        .input('Id', s.Int, id)
        .input('LastMaint', s.Date, doneDate)
        .input('NextDue', s.Date, nextDue)
        .input('IntervalDays', s.Int, intervalDays)
        .input('MaintStatus', s.NVarChar(30), maintState.maintenanceStatus)
        .input('ByUser', s.Int, req.user.userId)
        .query(`
          UPDATE dbo.Machines
          SET LastMaintenanceDate = @LastMaint,
              NextMaintenanceDueDate = @NextDue,
              MaintenanceIntervalDays = @IntervalDays,
              OperatingHoursSinceMaint = 0,
              MaintenanceStatus = @MaintStatus,
              LastMaintainedBy = @ByUser,
              LastMaintainedAt = SYSUTCDATETIME(),
              UpdatedAt = SYSUTCDATETIME()
          OUTPUT INSERTED.*
          WHERE MachineId = @Id
        `);

      if (prev.MachineCode) {
        await new s.Request(tx)
          .input('EquipmentCode', s.NVarChar(30), prev.MachineCode.slice(0, 30))
          .input('CompletionDate', s.Date, doneDate)
          .input('ByUser', s.Int, req.user.userId)
          .query(`
            UPDATE dbo.Equipment SET Status = 'WORKING', UpdatedAt = SYSUTCDATETIME()
            WHERE EquipmentCode = @EquipmentCode;
            UPDATE ml
            SET ml.Status = 'COMPLETED', ml.CompletionDate = @CompletionDate, ml.ApprovedBy = @ByUser, ml.UpdatedAt = SYSUTCDATETIME()
            FROM dbo.MaintenanceLogs ml
            INNER JOIN dbo.Equipment eq ON eq.EquipmentId = ml.EquipmentId
            WHERE eq.EquipmentCode = @EquipmentCode AND ml.Status <> 'COMPLETED';
          `);
      }

      if (Number(repairCost || 0) > 0) {
        const maintLogIns = await new s.Request(tx)
          .input('MachineId', s.Int, id)
          .input('EntryDate', s.Date, doneDate)
          .input('InUseCount', s.Int, Number(prev.TotalCount || 1))
          .input('RepairCost', s.Decimal(14, 2), Number(repairCost))
          .input('Vendor', s.NVarChar(150), assignedTechnician || null)
          .input('Remarks', s.NVarChar(500), remarks || `Maintenance on ${doneDate}`)
          .input('EnteredBy', s.Int, req.user.userId)
          .query(`
            INSERT INTO dbo.MachineDailyStatusLogs
              (MachineId, EntryDate, InUseCount, NotInUseCount, IssueNotWorkingCount, GivenForRepairCount,
               RepairCost, VendorOrTechnician, RepairStatus, Remarks, EnteredBy)
            OUTPUT INSERTED.StatusLogId
            VALUES
              (@MachineId, @EntryDate, @InUseCount, 0, 0, 0,
               @RepairCost, @Vendor, 'COMPLETED', @Remarks, @EnteredBy)
          `);
        await syncRepairCostToExpenseRegister({
          tx,
          s,
          repairCost,
          expenseDate: doneDate,
          saltpanId: null,
          vendorName: assignedTechnician || null,
          referenceNumber: `MCH-MAINT-${id}-${maintLogIns.recordset[0].StatusLogId}`,
          description: `Scheduled Maintenance: ${prev.MachineName} (${prev.MachineCode})`,
          remarks,
          userId: req.user.userId,
          autoApprove: req.user.role !== 'SUPERVISOR',
        });
      }

      // Clear any previous overdue/reminder notifications once machine is maintained
      await new s.Request(tx)
        .input('MachineId', s.Int, id)
        .query(`
          DELETE FROM dbo.Notifications
          WHERE RelatedRecordId = @MachineId
            AND RelatedModule IN ('MachinesMaintReminder', 'MachinesMaintOverdue', 'MachinesMaintained')
        `);

      await logAudit({
        transaction: tx,
        userId: req.user.userId,
        username: req.user.username,
        action: 'UPDATE',
        module: 'MachinesMaintenance',
        recordId: id,
        previousValue: prev,
        newValue: upd.recordset[0],
        changeReason: remarks || 'Machine maintenance completed',
        ipAddress: req.clientIp,
      });

      return upd.recordset[0];
    });

    res.json({ success: true, data: updated, message: 'Machine marked as maintained and all roles notified' });
  } catch (err) {
    next(err);
  }
}

async function listMachineTypes(req, res, next) {
  try {
    const r = await executeQuery(`
      SELECT mt.*, cu.FullName AS CreatedByName
      FROM dbo.MachineTypes mt
      LEFT JOIN dbo.Users cu ON cu.UserId = mt.CreatedBy
      WHERE mt.IsActive = 1
      ORDER BY mt.TypeName ASC
    `);
    res.json({ success: true, data: r.recordset });
  } catch (err) {
    next(err);
  }
}

async function createMachineType(req, res, next) {
  try {
    const { typeName, substituteCount = 0, description = null } = req.body;
    const cleanName = String(typeName).trim();
    const typeCode = cleanName.toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_|_$/g, '') || 'GENERAL';

    const created = await withTransaction(async (tx, s) => {
      const dup = await new s.Request(tx)
        .input('TypeCode', s.NVarChar(60), typeCode)
        .input('TypeName', s.NVarChar(120), cleanName.toLowerCase())
        .query(`
          SELECT TOP 1 MachineTypeId FROM dbo.MachineTypes
          WHERE IsActive = 1 AND (UPPER(TypeCode) = UPPER(@TypeCode) OR LOWER(LTRIM(RTRIM(TypeName))) = @TypeName)
        `);
      if (dup.recordset[0]) {
        throw new ApiError(409, `Duplicate entry blocked: Machine type "${cleanName}" already exists`);
      }

      const ins = await new s.Request(tx)
        .input('TypeCode', s.NVarChar(60), typeCode)
        .input('TypeName', s.NVarChar(120), cleanName)
        .input('SubstituteCount', s.Int, Number(substituteCount || 0))
        .input('Description', s.NVarChar(300), description ? String(description).trim() : null)
        .input('CreatedBy', s.Int, req.user.userId)
        .query(`
          INSERT INTO dbo.MachineTypes (TypeCode, TypeName, SubstituteCount, Description, CreatedBy)
          OUTPUT INSERTED.*
          VALUES (@TypeCode, @TypeName, @SubstituteCount, @Description, @CreatedBy)
        `);

      const row = ins.recordset[0];
      if (Number(row.SubstituteCount) === 0) {
        for (const roleTarget of ['MD', 'MANAGER', 'SUPERVISOR']) {
          await createNotification({
            transaction: tx,
            roleTarget,
            title: `Zero Substitute Machines: ${row.TypeName}`,
            message: `Substitute machines count for machine type "${row.TypeName}" is 0. Please arrange substitute/backup machinery.`,
            notificationType: 'ALERT',
            relatedModule: 'MachineTypesZeroSub',
            relatedRecordId: row.MachineTypeId,
          });
        }
      }

      await logAudit({
        transaction: tx,
        userId: req.user.userId,
        username: req.user.username,
        action: 'CREATE',
        module: 'MachineTypes',
        recordId: row.MachineTypeId,
        newValue: row,
        ipAddress: req.clientIp,
      });

      return row;
    });

    res.status(201).json({ success: true, data: created });
  } catch (err) {
    next(err);
  }
}

async function updateMachineType(req, res, next) {
  try {
    const id = parseInt(req.params.id, 10);
    const { typeName, substituteCount, description } = req.body;
    const updated = await withTransaction(async (tx, s) => {
      const prevRes = await new s.Request(tx).input('Id', s.Int, id).query(`SELECT * FROM dbo.MachineTypes WITH (UPDLOCK) WHERE MachineTypeId = @Id AND IsActive = 1`);
      const prev = prevRes.recordset[0];
      if (!prev) throw new ApiError(404, 'Machine type not found');

      const nextName = typeName ? String(typeName).trim() : prev.TypeName;
      const nextSub = substituteCount !== undefined && substituteCount !== null ? Number(substituteCount) : prev.SubstituteCount;
      const nextDesc = description !== undefined ? (description ? String(description).trim() : null) : prev.Description;

      const upd = await new s.Request(tx)
        .input('Id', s.Int, id)
        .input('TypeName', s.NVarChar(120), nextName)
        .input('SubstituteCount', s.Int, nextSub)
        .input('Description', s.NVarChar(300), nextDesc)
        .query(`
          UPDATE dbo.MachineTypes
          SET TypeName = @TypeName, SubstituteCount = @SubstituteCount, Description = @Description, UpdatedAt = SYSUTCDATETIME()
          OUTPUT INSERTED.*
          WHERE MachineTypeId = @Id
        `);

      if (nextSub === 0) {
        await createNotification({
          transaction: tx,
          roleTarget: 'MD',
          title: `Zero Substitute Machines: ${nextName}`,
          message: `Substitute machines count for machine type "${nextName}" is 0. Please arrange substitute/backup machinery.`,
          notificationType: 'ALERT',
          relatedModule: 'MachineTypesZeroSub',
          relatedRecordId: id,
        });
      }

      return upd.recordset[0];
    });

    res.json({ success: true, data: updated });
  } catch (err) {
    next(err);
  }
}

async function listMachineStatusLogs(req, res, next) {
  try {
    const { page, limit, offset } = parsePagination(req.query);
    const conds = ['m.IsActive = 1'];
    const params = [
      { name: 'Offset', type: sql.Int, value: offset },
      { name: 'Limit', type: sql.Int, value: limit },
    ];

    if (req.query.machineId) {
      conds.push('l.MachineId = @MachineId');
      params.push({ name: 'MachineId', type: sql.Int, value: parseInt(req.query.machineId, 10) });
    }
    if (req.query.repairStatus) {
      conds.push('l.RepairStatus = @RepairStatus');
      params.push({ name: 'RepairStatus', type: sql.NVarChar(30), value: req.query.repairStatus });
    }
    if (req.query.startDate) {
      conds.push('l.EntryDate >= @StartDate');
      params.push({ name: 'StartDate', type: sql.Date, value: req.query.startDate });
    }
    if (req.query.endDate) {
      conds.push('l.EntryDate <= @EndDate');
      params.push({ name: 'EndDate', type: sql.Date, value: req.query.endDate });
    }

    const whereSql = conds.join(' AND ');
    const countRes = await executeQuery(
      `SELECT COUNT(*) AS Total
       FROM dbo.MachineDailyStatusLogs l
       INNER JOIN dbo.Machines m ON m.MachineId = l.MachineId
       WHERE ${whereSql}`,
      params
    );
    const rowsRes = await executeQuery(
      `SELECT
         l.*,
         m.MachineCode,
         m.MachineName,
         m.MachineType,
         m.Location AS MachineLocation,
         m.TotalCount AS FixedTotalCount,
         s.PanNumber,
         s.PanName,
         u.FullName AS EnteredByName
       FROM dbo.MachineDailyStatusLogs l
       INNER JOIN dbo.Machines m ON m.MachineId = l.MachineId
       LEFT JOIN dbo.Saltpans s ON s.SaltpanId = l.SaltpanId
       INNER JOIN dbo.Users u ON u.UserId = l.EnteredBy
       WHERE ${whereSql}
       ORDER BY l.EntryDate DESC, l.StatusLogId DESC
       OFFSET @Offset ROWS FETCH NEXT @Limit ROWS ONLY`,
      params
    );
    res.json(paginatedResponse(rowsRes.recordset, countRes.recordset[0].Total, page, limit));
  } catch (err) {
    next(err);
  }
}

async function createMachineStatusLog(req, res, next) {
  try {
    const b = req.body;
    if (b.saltpanId && !hasSaltpanAccess(req.user, b.saltpanId)) {
      throw new ApiError(403, 'You do not have access to the selected saltpan');
    }

    const entryDate = b.entryDate || new Date().toISOString().slice(0, 10);

    const created = await withTransaction(async (tx, s) => {
      const mRes = await new s.Request(tx)
        .input('MachineId', s.Int, b.machineId)
        .query(`SELECT MachineId, MachineCode, MachineName, TotalCount FROM dbo.Machines WHERE MachineId = @MachineId AND IsActive = 1`);
      const machine = mRes.recordset[0];
      if (!machine) throw new ApiError(404, 'Machine not found');

      const dupLog = await new s.Request(tx)
        .input('MachineId', s.Int, b.machineId)
        .input('EntryDate', s.Date, entryDate)
        .input('SaltpanId', s.Int, b.saltpanId || 0)
        .query(`
          SELECT TOP 1 StatusLogId FROM dbo.MachineDailyStatusLogs
          WHERE MachineId = @MachineId AND EntryDate = @EntryDate AND ISNULL(SaltpanId, 0) = @SaltpanId
        `);
      if (dupLog.recordset[0]) {
        throw new ApiError(409, `Duplicate entry blocked: Machine status already recorded for ${machine.MachineName} on ${entryDate}`);
      }

      const total = Number(machine.TotalCount);
      const inUse = Number(b.inUseCount || 0);
      const notInUse = Number(b.notInUseCount || 0);
      const issueNotWorking = Number(b.issueNotWorkingCount || 0);
      const givenForRepair = Number(b.givenForRepairCount || 0);

      if (inUse > total || notInUse > total || issueNotWorking > total || givenForRepair > total) {
        throw new ApiError(400, `Individual machine counts cannot exceed the fixed total count (${total}) for ${machine.MachineName}`);
      }
      if (inUse + notInUse + issueNotWorking > total) {
        throw new ApiError(400, `In Use (${inUse}) + Not In Use (${notInUse}) + Issue/Not Working (${issueNotWorking}) exceeds fixed total count (${total}) for ${machine.MachineName}`);
      }

      const effectiveRepairStatus = b.repairStatus && b.repairStatus !== 'NONE'
        ? b.repairStatus
        : (givenForRepair > 0 ? 'IN_REPAIR' : 'NONE');

      const ins = await new s.Request(tx)
        .input('MachineId', s.Int, b.machineId)
        .input('SaltpanId', s.Int, b.saltpanId || null)
        .input('EntryDate', s.Date, entryDate)
        .input('InUseCount', s.Int, inUse)
        .input('NotInUseCount', s.Int, notInUse)
        .input('IssueNotWorkingCount', s.Int, issueNotWorking)
        .input('IssueDetails', s.NVarChar(1000), b.issueDetails || null)
        .input('GivenForRepairCount', s.Int, givenForRepair)
        .input('RepairCost', s.Decimal(14, 2), Number(b.repairCost || 0))
        .input('VendorOrTechnician', s.NVarChar(150), b.vendorOrTechnician || null)
        .input('RepairStatus', s.NVarChar(30), effectiveRepairStatus)
        .input('ExpectedReturnDate', s.Date, b.expectedReturnDate || null)
        .input('OperatingHoursLogged', s.Decimal(10, 2), Number(b.operatingHoursLogged || 0))
        .input('Remarks', s.NVarChar(500), b.remarks || null)
        .input('EnteredBy', s.Int, req.user.userId)
        .query(`
          INSERT INTO dbo.MachineDailyStatusLogs
            (MachineId, SaltpanId, EntryDate, InUseCount, NotInUseCount, IssueNotWorkingCount, IssueDetails,
             GivenForRepairCount, RepairCost, VendorOrTechnician, RepairStatus, ExpectedReturnDate, OperatingHoursLogged, Remarks, EnteredBy)
          OUTPUT INSERTED.*
          VALUES
            (@MachineId, @SaltpanId, @EntryDate, @InUseCount, @NotInUseCount, @IssueNotWorkingCount, @IssueDetails,
             @GivenForRepairCount, @RepairCost, @VendorOrTechnician, @RepairStatus, @ExpectedReturnDate, @OperatingHoursLogged, @Remarks, @EnteredBy)
        `);

      if (Number(b.operatingHoursLogged || 0) > 0) {
        await new s.Request(tx)
          .input('MachineId', s.Int, b.machineId)
          .input('Hrs', s.Decimal(10, 2), Number(b.operatingHoursLogged))
          .query(`
            UPDATE dbo.Machines
            SET OperatingHoursSinceMaint = ISNULL(OperatingHoursSinceMaint, 0) + @Hrs,
                UpdatedAt = SYSUTCDATETIME()
            WHERE MachineId = @MachineId
          `);
      }

      if (Number(b.repairCost || 0) > 0) {
        await syncRepairCostToExpenseRegister({
          tx,
          s,
          repairCost: b.repairCost,
          expenseDate: entryDate,
          saltpanId: b.saltpanId || null,
          vendorName: b.vendorOrTechnician || null,
          referenceNumber: `MCH-LOG-${ins.recordset[0].StatusLogId}`,
          description: `Machinery Repair (${machine.MachineName})${b.issueDetails ? `: ${b.issueDetails}` : ''}`,
          remarks: b.remarks || null,
          userId: req.user.userId,
          autoApprove: req.user.role !== 'SUPERVISOR',
        });
      }

      if (issueNotWorking > 0 || givenForRepair > 0 || Number(b.repairCost || 0) > 0) {
        const msg = `${machine.MachineName}: ${inUse} in use, ${notInUse} not in use, ${issueNotWorking} not working${b.issueDetails ? ` (${b.issueDetails})` : ''}, ${givenForRepair} sent for repair (Cost: ₹${Number(b.repairCost || 0).toLocaleString('en-IN')}).`;
        for (const roleTarget of ['MANAGER', 'MD', 'PA']) {
          await createNotification({
            transaction: tx,
            roleTarget,
            title: `Machine Status Alert (${machine.MachineName})`,
            message: msg,
            notificationType: 'MACHINERY_STATUS',
            relatedModule: 'MachineDailyStatusLogs',
            relatedRecordId: ins.recordset[0].StatusLogId,
          });
        }
      }

      await logAudit({
        transaction: tx,
        userId: req.user.userId,
        username: req.user.username,
        action: 'CREATE',
        module: 'MachineDailyStatusLogs',
        recordId: ins.recordset[0].StatusLogId,
        newValue: ins.recordset[0],
        ipAddress: req.clientIp,
      });

      return ins.recordset[0];
    });

    await syncMachineMaintenanceAndSubstituteAlerts().catch(() => {});
    res.status(201).json({ success: true, data: created });
  } catch (err) {
    next(err);
  }
}

async function deleteMachine(req, res, next) {
  try {
    const machineId = Number(req.params.id);
    if (!Number.isInteger(machineId) || machineId <= 0) {
      throw new ApiError(400, 'Invalid MachineId');
    }

    const removed = await withTransaction(async (tx, s) => {
      const existingRes = await new s.Request(tx)
        .input('MachineId', s.Int, machineId)
        .query(`SELECT * FROM dbo.Machines WHERE MachineId = @MachineId AND IsActive = 1`);
      const existing = existingRes.recordset[0];
      if (!existing) throw new ApiError(404, 'Machine not found');

      await new s.Request(tx)
        .input('MachineId', s.Int, machineId)
        .query(`UPDATE dbo.Machines SET IsActive = 0, UpdatedAt = SYSUTCDATETIME() WHERE MachineId = @MachineId`);

      await logAudit({
        transaction: tx,
        userId: req.user.userId,
        username: req.user.username,
        action: 'DELETE',
        module: 'Machines',
        recordId: machineId,
        oldValue: existing,
        ipAddress: req.clientIp,
      });

      return existing;
    });

    await syncMachineMaintenanceAndSubstituteAlerts().catch(() => {});
    res.json({ success: true, message: `Machine ${removed.MachineCode} deleted`, data: { MachineId: machineId } });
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
  listMachines,
  getNextMachineCode,
  createMachine,
  deleteMachine,
  markMachineMaintained,
  listMachineTypes,
  createMachineType,
  updateMachineType,
  listMachineStatusLogs,
  createMachineStatusLog,
};
