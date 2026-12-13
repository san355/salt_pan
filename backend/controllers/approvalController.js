const { executeQuery, withTransaction, sql } = require('../config/db');
const ApiError = require('../utils/apiError');
const { logAudit } = require('../utils/auditLogger');
const { createNotification } = require('../utils/notificationHelper');
const { applyStockMovement } = require('../services/stockService');
const { parsePagination, paginatedResponse } = require('../utils/queryPagination');
const { getSaltpanScopeFilter } = require('../middleware/rbac');

const MODULE_META = {
  DailyEntries: { table: 'DailyEntries', pk: 'DailyEntryId' },
  SaltProduction: { table: 'SaltProduction', pk: 'SaltProductionId' },
  GypsumEntries: { table: 'GypsumEntries', pk: 'GypsumEntryId' },
  ExpenseRegister: { table: 'ExpenseRegister', pk: 'ExpenseId' },
};

async function listApprovals(req, res, next) {
  try {
    const { page, limit, offset } = parsePagination(req.query);
    const scope = getSaltpanScopeFilter(req.user, 'ISNULL(a.SaltpanId, 0)');
    const conds = [req.user.role === 'SUPERVISOR' ? `a.SubmittedBy = @MeId` : (req.user.role === 'MANAGER' ? `(a.SaltpanId IS NULL OR ${scope.clause})` : '1=1')];
    const params = [
      { name: 'MeId', type: sql.Int, value: req.user.userId },
      { name: 'Offset', type: sql.Int, value: offset },
      { name: 'Limit', type: sql.Int, value: limit },
    ];

    if (req.query.status) {
      conds.push('a.CurrentStatus = @Status');
      params.push({ name: 'Status', type: sql.NVarChar(30), value: req.query.status });
    }
    if (req.query.moduleName) {
      conds.push('a.ModuleName = @ModuleName');
      params.push({ name: 'ModuleName', type: sql.NVarChar(50), value: req.query.moduleName });
    }

    const whereSql = conds.join(' AND ');
    const countRes = await executeQuery(`SELECT COUNT(*) AS Total FROM dbo.Approvals a WHERE ${whereSql}`, params);
    const rowsRes = await executeQuery(
      `SELECT a.*, s.PanNumber, s.PanName,
              sub.FullName AS SubmittedByName,
              act.FullName AS ActionByName,
              de.EntryDate, de.Shift, de.SaltProductionMT, de.GypsumCollectedMT, de.BrineDensityBe, de.RawSeawaterReceivedKL
       FROM dbo.Approvals a
       LEFT JOIN dbo.Saltpans s ON s.SaltpanId = a.SaltpanId
       INNER JOIN dbo.Users sub ON sub.UserId = a.SubmittedBy
       LEFT JOIN dbo.Users act ON act.UserId = a.ActionBy
       LEFT JOIN dbo.DailyEntries de ON de.DailyEntryId = a.DailyEntryId
       WHERE ${whereSql}
       ORDER BY a.SubmittedAt DESC, a.ApprovalId DESC
       OFFSET @Offset ROWS FETCH NEXT @Limit ROWS ONLY`,
      params
    );
    res.json(paginatedResponse(rowsRes.recordset, countRes.recordset[0].Total, page, limit));
  } catch (err) {
    next(err);
  }
}

async function listPendingApprovals(req, res, next) {
  req.query.status = req.query.status || 'SUBMITTED';
  return listApprovals(req, res, next);
}

async function getApprovalDetail(req, res, next) {
  try {
    const id = parseInt(req.params.id, 10);
    const appRes = await executeQuery(
      `SELECT a.*, s.PanNumber, s.PanName, sub.FullName AS SubmittedByName, act.FullName AS ActionByName
       FROM dbo.Approvals a
       LEFT JOIN dbo.Saltpans s ON s.SaltpanId = a.SaltpanId
       INNER JOIN dbo.Users sub ON sub.UserId = a.SubmittedBy
       LEFT JOIN dbo.Users act ON act.UserId = a.ActionBy
       WHERE a.ApprovalId = @Id`,
      [{ name: 'Id', type: sql.Int, value: id }]
    );
    const approval = appRes.recordset[0];
    if (!approval) throw new ApiError(404, 'Approval record not found');

    const meta = MODULE_META[approval.ModuleName];
    let sourceRecord = null;
    if (meta) {
      const srcRes = await executeQuery(
        `SELECT * FROM dbo.${meta.table} WHERE ${meta.pk} = @RecordId`,
        [{ name: 'RecordId', type: sql.Int, value: approval.RecordId }]
      );
      sourceRecord = srcRes.recordset[0] || null;
    }

    const histRes = await executeQuery(
      `SELECT ah.*, u.FullName AS ActionByName, u.Username AS ActionByUsername
       FROM dbo.ApprovalHistory ah
       INNER JOIN dbo.Users u ON u.UserId = ah.ActionBy
       WHERE ah.ApprovalId = @Id
       ORDER BY ah.ActionAt ASC`,
      [{ name: 'Id', type: sql.Int, value: id }]
    );

    res.json({
      success: true,
      data: {
        approval,
        sourceRecord,
        history: histRes.recordset,
      },
    });
  } catch (err) {
    next(err);
  }
}

async function approveRecord(req, res, next) {
  try {
    const id = parseInt(req.params.id, 10);
    const comments = (req.body?.comments || 'Verified and approved').trim();

    await withTransaction(async (tx, s) => {
      const appRes = await new s.Request(tx)
        .input('Id', s.Int, id)
        .query(`SELECT * FROM dbo.Approvals WITH (UPDLOCK, HOLDLOCK) WHERE ApprovalId = @Id`);
      const app = appRes.recordset[0];
      if (!app) throw new ApiError(404, 'Approval item not found');

      if (app.SubmittedBy === req.user.userId) {
        throw new ApiError(403, 'Users cannot approve their own submitted entries');
      }
      if (!['SUBMITTED', 'UNDER_REVIEW'].includes(app.CurrentStatus)) {
        throw new ApiError(400, `Cannot approve an entry in status ${app.CurrentStatus}`);
      }

      const meta = MODULE_META[app.ModuleName];
      if (!meta) throw new ApiError(400, `Unsupported approval module: ${app.ModuleName}`);

      // Update source record and post stock if SaltProduction / GypsumEntries
      const srcRes = await new s.Request(tx)
        .input('RecordId', s.Int, app.RecordId)
        .query(`SELECT * FROM dbo.${meta.table} WITH (UPDLOCK) WHERE ${meta.pk} = @RecordId`);
      const src = srcRes.recordset[0];
      if (!src) throw new ApiError(404, 'Source record not found');

      if (app.ModuleName === 'DailyEntries') {
        await new s.Request(tx)
          .input('RecordId', s.Int, app.RecordId)
          .input('UserId', s.Int, req.user.userId)
          .query(`
            UPDATE dbo.DailyEntries
            SET Status = 'APPROVED', VerifiedBy = @UserId, VerifiedAt = SYSUTCDATETIME(),
                ApprovedBy = @UserId, ApprovedAt = SYSUTCDATETIME(),
                IsDailyClosed = 1, DailyClosedAt = SYSUTCDATETIME(), DailyClosedBy = @UserId,
                UpdatedAt = SYSUTCDATETIME()
            WHERE DailyEntryId = @RecordId
          `);
      } else if (app.ModuleName === 'ExpenseRegister') {
        await new s.Request(tx)
          .input('RecordId', s.Int, app.RecordId)
          .input('UserId', s.Int, req.user.userId)
          .query(`
            UPDATE dbo.ExpenseRegister
            SET Status = 'APPROVED', ApprovedBy = @UserId, ApprovedAt = SYSUTCDATETIME(), UpdatedAt = SYSUTCDATETIME()
            WHERE ExpenseId = @RecordId
          `);
      } else {
        await new s.Request(tx)
          .input('RecordId', s.Int, app.RecordId)
          .query(`UPDATE dbo.${meta.table} SET Status = 'APPROVED', UpdatedAt = SYSUTCDATETIME() WHERE ${meta.pk} = @RecordId`);
      }

      // Post stock movements on approval for SaltProduction & GypsumEntries
      if (app.ModuleName === 'SaltProduction' && src.Remarks) {
        const m = String(src.Remarks).match(/Mapped from Pan Data \(#(\d+)\)/);
        if (m) {
          await new s.Request(tx)
            .input('PanEntryId', s.Int, parseInt(m[1], 10))
            .input('UserId', s.Int, req.user.userId)
            .query(`UPDATE dbo.PanDailyEntries SET ApprovalStatus = 'APPROVED', ValidationStatus = 'APPROVED', ApprovedBy = @UserId, ApprovedAt = SYSUTCDATETIME(), UpdatedAt = SYSUTCDATETIME() WHERE PanEntryId = @PanEntryId`);
        }
      }
      if (app.ModuleName === 'GypsumEntries' && src.Remarks) {
        const gm = String(src.Remarks).match(/Mapped from Pan Data \(#(\d+)\)/);
        if (gm) {
          await new s.Request(tx)
            .input('PanEntryId', s.Int, parseInt(gm[1], 10))
            .input('UserId', s.Int, req.user.userId)
            .query(`UPDATE dbo.PanDailyEntries SET ApprovalStatus = 'APPROVED', ValidationStatus = 'APPROVED', ApprovedBy = @UserId, ApprovedAt = SYSUTCDATETIME(), UpdatedAt = SYSUTCDATETIME() WHERE PanEntryId = @PanEntryId`);
        }
      }
      if (app.ModuleName === 'SaltProduction' && Number(src.ProductionQuantityMT) > 0) {
        await applyStockMovement({
          transaction: tx,
          productId: src.ProductId,
          saltpanId: src.SaltpanId,
          transactionType: 'PRODUCTION_RECEIPT',
          quantityMT: src.ProductionQuantityMT,
          referenceType: 'SaltProduction',
          referenceId: src.SaltProductionId,
          reason: `Approved salt production (${src.ProductionDate})`,
          idempotencyKey: `APPROVE_SALT_${src.SaltProductionId}`,
          userId: req.user.userId,
          approvedBy: req.user.userId,
        });
      } else if (app.ModuleName === 'GypsumEntries' && Number(src.CollectedQuantityMT) > 0) {
        const gypProd = await new s.Request(tx).query(`SELECT TOP 1 ProductId FROM dbo.Products WHERE Category = 'GYPSUM' AND IsActive = 1 ORDER BY ProductId`);
        if (gypProd.recordset[0]) {
          await applyStockMovement({
            transaction: tx,
            productId: gypProd.recordset[0].ProductId,
            saltpanId: src.SaltpanId || null,
            transactionType: 'GYPSUM_COLLECTION',
            quantityMT: src.CollectedQuantityMT,
            referenceType: 'GypsumEntries',
            referenceId: src.GypsumEntryId,
            reason: `Approved gypsum collection (${src.EntryDate})`,
            idempotencyKey: `APPROVE_GYP_${src.GypsumEntryId}`,
            userId: req.user.userId,
            approvedBy: req.user.userId,
          });
        }
      }

      if (app.ModuleName === 'SaltProduction') {
        const spRes = await new s.Request(tx).input('RecordId', s.Int, app.RecordId).query(`SELECT Remarks FROM dbo.SaltProduction WHERE SaltProductionId = @RecordId`);
        const m = String(spRes.recordset[0]?.Remarks || '').match(/Mapped from Pan Data \(#(\d+)\)/);
        if (m) {
          await new s.Request(tx)
            .input('PanEntryId', s.Int, parseInt(m[1], 10))
            .input('UserId', s.Int, req.user.userId)
            .input('Reason', s.NVarChar(500), reason)
            .query(`UPDATE dbo.PanDailyEntries SET ApprovalStatus = 'REJECTED', ValidationStatus = 'REJECTED', ApprovedBy = @UserId, ApprovedAt = SYSUTCDATETIME(), ManagerRemarks = @Reason, UpdatedAt = SYSUTCDATETIME() WHERE PanEntryId = @PanEntryId`);
        }
      }
      if (app.ModuleName === 'GypsumEntries') {
        const gRes = await new s.Request(tx).input('RecordId', s.Int, app.RecordId).query(`SELECT Remarks FROM dbo.GypsumEntries WHERE GypsumEntryId = @RecordId`);
        const gm = String(gRes.recordset[0]?.Remarks || '').match(/Mapped from Pan Data \(#(\d+)\)/);
        if (gm) {
          await new s.Request(tx)
            .input('PanEntryId', s.Int, parseInt(gm[1], 10))
            .input('UserId', s.Int, req.user.userId)
            .input('Reason', s.NVarChar(500), reason)
            .query(`UPDATE dbo.PanDailyEntries SET ApprovalStatus = 'REJECTED', ValidationStatus = 'REJECTED', ApprovedBy = @UserId, ApprovedAt = SYSUTCDATETIME(), ManagerRemarks = @Reason, UpdatedAt = SYSUTCDATETIME() WHERE PanEntryId = @PanEntryId`);
        }
      }
      await new s.Request(tx)
        .input('Id', s.Int, id)
        .input('UserId', s.Int, req.user.userId)
        .query(`
          UPDATE dbo.Approvals
          SET CurrentStatus = 'APPROVED', ActionBy = @UserId, ActionAt = SYSUTCDATETIME(), UpdatedAt = SYSUTCDATETIME()
          WHERE ApprovalId = @Id
        `);

      await new s.Request(tx)
        .input('ApprovalId', s.Int, id)
        .input('FromStatus', s.NVarChar(30), app.CurrentStatus)
        .input('ActionBy', s.Int, req.user.userId)
        .input('Comments', s.NVarChar(500), comments)
        .query(`
          INSERT INTO dbo.ApprovalHistory (ApprovalId, Action, FromStatus, ToStatus, ActionBy, Comments)
          VALUES (@ApprovalId, 'APPROVED', @FromStatus, 'APPROVED', @ActionBy, @Comments)
        `);

      await createNotification({
        transaction: tx,
        userId: app.SubmittedBy,
        title: `${app.ModuleName} Approved`,
        message: `Your submission #${app.RecordId} was approved by ${req.user.fullName}.`,
        notificationType: 'APPROVAL',
        relatedModule: app.ModuleName,
        relatedRecordId: app.RecordId,
      });

      await createNotification({
        transaction: tx,
        roleTarget: 'MD',
        title: `${app.ModuleName} Approved`,
        message: `${app.ModuleName} #${app.RecordId} approved by ${req.user.fullName} and mapped to MD Dashboard.`,
        notificationType: 'APPROVAL',
        relatedModule: app.ModuleName,
        relatedRecordId: app.RecordId,
      });

      await logAudit({
        transaction: tx,
        userId: req.user.userId,
        username: req.user.username,
        action: 'APPROVE',
        module: app.ModuleName,
        recordId: app.RecordId,
        previousValue: { Status: app.CurrentStatus },
        newValue: { Status: 'APPROVED' },
        changeReason: comments,
        ipAddress: req.clientIp,
      });
    });

    res.json({ success: true, message: 'Record approved and locked' });
  } catch (err) {
    next(err);
  }
}

async function rejectRecord(req, res, next) {
  try {
    const id = parseInt(req.params.id, 10);
    const reason = (req.body?.reason || '').trim();
    if (!reason || reason.length < 3) {
      throw new ApiError(400, 'Rejection reason is required (minimum 3 characters)');
    }

    await withTransaction(async (tx, s) => {
      const appRes = await new s.Request(tx)
        .input('Id', s.Int, id)
        .query(`SELECT * FROM dbo.Approvals WITH (UPDLOCK, HOLDLOCK) WHERE ApprovalId = @Id`);
      const app = appRes.recordset[0];
      if (!app) throw new ApiError(404, 'Approval item not found');
      if (!['SUBMITTED', 'UNDER_REVIEW'].includes(app.CurrentStatus)) {
        throw new ApiError(400, `Cannot reject an entry in status ${app.CurrentStatus}`);
      }

      const meta = MODULE_META[app.ModuleName];
      if (!meta) throw new ApiError(400, `Unsupported approval module: ${app.ModuleName}`);

      if (app.ModuleName === 'DailyEntries') {
        await new s.Request(tx)
          .input('RecordId', s.Int, app.RecordId)
          .input('Reason', s.NVarChar(500), reason)
          .query(`UPDATE dbo.DailyEntries SET Status = 'REJECTED', RejectionReason = @Reason, UpdatedAt = SYSUTCDATETIME() WHERE DailyEntryId = @RecordId`);
      } else {
        await new s.Request(tx)
          .input('RecordId', s.Int, app.RecordId)
          .query(`UPDATE dbo.${meta.table} SET Status = 'REJECTED', UpdatedAt = SYSUTCDATETIME() WHERE ${meta.pk} = @RecordId`);
      }

      if (app.ModuleName === 'SaltProduction') {
        const spRes = await new s.Request(tx).input('RecordId', s.Int, app.RecordId).query(`SELECT Remarks FROM dbo.SaltProduction WHERE SaltProductionId = @RecordId`);
        const m = String(spRes.recordset[0]?.Remarks || '').match(/Mapped from Pan Data \(#(\d+)\)/);
        if (m) {
          await new s.Request(tx)
            .input('PanEntryId', s.Int, parseInt(m[1], 10))
            .input('UserId', s.Int, req.user.userId)
            .input('Reason', s.NVarChar(500), reason)
            .query(`UPDATE dbo.PanDailyEntries SET ApprovalStatus = 'REJECTED', ValidationStatus = 'REJECTED', ApprovedBy = @UserId, ApprovedAt = SYSUTCDATETIME(), ManagerRemarks = @Reason, UpdatedAt = SYSUTCDATETIME() WHERE PanEntryId = @PanEntryId`);
        }
      }
      if (app.ModuleName === 'GypsumEntries') {
        const gRes = await new s.Request(tx).input('RecordId', s.Int, app.RecordId).query(`SELECT Remarks FROM dbo.GypsumEntries WHERE GypsumEntryId = @RecordId`);
        const gm = String(gRes.recordset[0]?.Remarks || '').match(/Mapped from Pan Data \(#(\d+)\)/);
        if (gm) {
          await new s.Request(tx)
            .input('PanEntryId', s.Int, parseInt(gm[1], 10))
            .input('UserId', s.Int, req.user.userId)
            .input('Reason', s.NVarChar(500), reason)
            .query(`UPDATE dbo.PanDailyEntries SET ApprovalStatus = 'REJECTED', ValidationStatus = 'REJECTED', ApprovedBy = @UserId, ApprovedAt = SYSUTCDATETIME(), ManagerRemarks = @Reason, UpdatedAt = SYSUTCDATETIME() WHERE PanEntryId = @PanEntryId`);
        }
      }
      await new s.Request(tx)
        .input('Id', s.Int, id)
        .input('UserId', s.Int, req.user.userId)
        .input('Reason', s.NVarChar(500), reason)
        .query(`
          UPDATE dbo.Approvals
          SET CurrentStatus = 'REJECTED', ActionBy = @UserId, ActionAt = SYSUTCDATETIME(), RejectionReason = @Reason, UpdatedAt = SYSUTCDATETIME()
          WHERE ApprovalId = @Id
        `);

      await new s.Request(tx)
        .input('ApprovalId', s.Int, id)
        .input('FromStatus', s.NVarChar(30), app.CurrentStatus)
        .input('ActionBy', s.Int, req.user.userId)
        .input('Comments', s.NVarChar(500), reason)
        .query(`
          INSERT INTO dbo.ApprovalHistory (ApprovalId, Action, FromStatus, ToStatus, ActionBy, Comments)
          VALUES (@ApprovalId, 'REJECTED', @FromStatus, 'REJECTED', @ActionBy, @Comments)
        `);

      await createNotification({
        transaction: tx,
        userId: app.SubmittedBy,
        title: `${app.ModuleName} Rejected`,
        message: `Submission #${app.RecordId} was rejected by ${req.user.fullName}. Reason: ${reason}`,
        notificationType: 'REJECTION',
        relatedModule: app.ModuleName,
        relatedRecordId: app.RecordId,
      });

      await createNotification({
        transaction: tx,
        roleTarget: 'MD',
        title: `${app.ModuleName} Approved`,
        message: `${app.ModuleName} #${app.RecordId} approved by ${req.user.fullName} and mapped to MD Dashboard.`,
        notificationType: 'APPROVAL',
        relatedModule: app.ModuleName,
        relatedRecordId: app.RecordId,
      });

      await logAudit({
        transaction: tx,
        userId: req.user.userId,
        username: req.user.username,
        action: 'REJECT',
        module: app.ModuleName,
        recordId: app.RecordId,
        previousValue: { Status: app.CurrentStatus },
        newValue: { Status: 'REJECTED', RejectionReason: reason },
        changeReason: reason,
        ipAddress: req.clientIp,
      });
    });

    res.json({ success: true, message: 'Submission rejected and returned to submitter' });
  } catch (err) {
    next(err);
  }
}

async function requestCorrection(req, res, next) {
  try {
    const { moduleName, recordId, reason, proposedChanges } = req.body;
    const meta = MODULE_META[moduleName];
    if (!meta) throw new ApiError(400, 'Invalid moduleName for correction request');
    if (!reason || reason.trim().length < 5) throw new ApiError(400, 'Detailed correction reason is required');
    if (!proposedChanges || typeof proposedChanges !== 'object') throw new ApiError(400, 'proposedChanges object is required');

    const approvalId = await withTransaction(async (tx, s) => {
      const recRes = await new s.Request(tx)
        .input('RecordId', s.Int, recordId)
        .query(`SELECT * FROM dbo.${meta.table} WITH (UPDLOCK) WHERE ${meta.pk} = @RecordId`);
      const rec = recRes.recordset[0];
      if (!rec) throw new ApiError(404, 'Target record not found');
      if (rec.Status !== 'APPROVED') {
        throw new ApiError(400, 'Only APPROVED (locked) records require a correction request');
      }

      await new s.Request(tx)
        .input('RecordId', s.Int, recordId)
        .query(`UPDATE dbo.${meta.table} SET Status = 'CORRECTION_REQUESTED', UpdatedAt = SYSUTCDATETIME() WHERE ${meta.pk} = @RecordId`);

      const existingApp = await new s.Request(tx)
        .input('ModuleName', s.NVarChar(50), moduleName)
        .input('RecordId', s.Int, recordId)
        .query(`SELECT ApprovalId FROM dbo.Approvals WHERE ModuleName = @ModuleName AND RecordId = @RecordId`);

      let appId;
      const changesJson = JSON.stringify(proposedChanges);
      if (existingApp.recordset[0]) {
        appId = existingApp.recordset[0].ApprovalId;
        await new s.Request(tx)
          .input('Id', s.Int, appId)
          .input('Reason', s.NVarChar(500), reason)
          .input('Changes', s.NVarChar(sql.MAX), changesJson)
          .query(`
            UPDATE dbo.Approvals
            SET CurrentStatus = 'CORRECTION_REQUESTED', CorrectionReason = @Reason, ProposedChangesJson = @Changes, UpdatedAt = SYSUTCDATETIME()
            WHERE ApprovalId = @Id
          `);
      } else {
        const ins = await new s.Request(tx)
          .input('ModuleName', s.NVarChar(50), moduleName)
          .input('RecordId', s.Int, recordId)
          .input('SaltpanId', s.Int, rec.SaltpanId || null)
          .input('SubmittedBy', s.Int, req.user.userId)
          .input('Reason', s.NVarChar(500), reason)
          .input('Changes', s.NVarChar(sql.MAX), changesJson)
          .query(`
            INSERT INTO dbo.Approvals (ModuleName, RecordId, SaltpanId, SubmittedBy, CurrentStatus, CorrectionReason, ProposedChangesJson)
            OUTPUT INSERTED.ApprovalId
            VALUES (@ModuleName, @RecordId, @SaltpanId, @SubmittedBy, 'CORRECTION_REQUESTED', @Reason, @Changes)
          `);
        appId = ins.recordset[0].ApprovalId;
      }

      await new s.Request(tx)
        .input('ApprovalId', s.Int, appId)
        .input('ActionBy', s.Int, req.user.userId)
        .input('Comments', s.NVarChar(500), reason)
        .query(`
          INSERT INTO dbo.ApprovalHistory (ApprovalId, Action, FromStatus, ToStatus, ActionBy, Comments)
          VALUES (@ApprovalId, 'CORRECTION_REQUESTED', 'APPROVED', 'CORRECTION_REQUESTED', @ActionBy, @Comments)
        `);

      await createNotification({
        transaction: tx,
        roleTarget: 'MANAGER',
        title: `Correction Requested (${moduleName} #${recordId})`,
        message: `${req.user.fullName} requested correction: ${reason}`,
        notificationType: 'CORRECTION',
        relatedModule: moduleName,
        relatedRecordId: recordId,
      });

      await createNotification({
        transaction: tx,
        roleTarget: 'MD',
        title: `${app.ModuleName} Approved`,
        message: `${app.ModuleName} #${app.RecordId} approved by ${req.user.fullName} and mapped to MD Dashboard.`,
        notificationType: 'APPROVAL',
        relatedModule: app.ModuleName,
        relatedRecordId: app.RecordId,
      });

      await logAudit({
        transaction: tx,
        userId: req.user.userId,
        username: req.user.username,
        action: 'CORRECTION_REQUEST',
        module: moduleName,
        recordId,
        previousValue: rec,
        newValue: proposedChanges,
        changeReason: reason,
        ipAddress: req.clientIp,
      });

      return appId;
    });

    res.status(201).json({ success: true, data: { approvalId }, message: 'Correction request submitted for authorization' });
  } catch (err) {
    next(err);
  }
}

async function authorizeCorrection(req, res, next) {
  try {
    const id = parseInt(req.params.id, 10);
    const { decision, comments } = req.body; // 'APPROVE' or 'REJECT'
    if (!['APPROVE', 'REJECT'].includes(decision)) {
      throw new ApiError(400, 'decision must be APPROVE or REJECT');
    }

    await withTransaction(async (tx, s) => {
      const appRes = await new s.Request(tx)
        .input('Id', s.Int, id)
        .query(`SELECT * FROM dbo.Approvals WITH (UPDLOCK, HOLDLOCK) WHERE ApprovalId = @Id`);
      const app = appRes.recordset[0];
      if (!app) throw new ApiError(404, 'Approval item not found');
      if (app.CurrentStatus !== 'CORRECTION_REQUESTED') {
        throw new ApiError(400, 'Record is not in CORRECTION_REQUESTED state');
      }

      const meta = MODULE_META[app.ModuleName];
      const recRes = await new s.Request(tx)
        .input('RecordId', s.Int, app.RecordId)
        .query(`SELECT * FROM dbo.${meta.table} WITH (UPDLOCK) WHERE ${meta.pk} = @RecordId`);
      const prev = recRes.recordset[0];
      if (!prev) throw new ApiError(404, 'Source record not found');

      if (decision === 'APPROVE') {
        const changes = app.ProposedChangesJson ? JSON.parse(app.ProposedChangesJson) : {};
        // Whitelisted editable numeric/text fields per module
        const WHITELIST = {
          DailyEntries: ['SaltProductionMT', 'GypsumCollectedMT', 'RawSeawaterReceivedKL', 'WaterLevelCm', 'BrineDensityBe', 'RainfallMm', 'OtherObservations'],
          SaltProduction: ['ProductionQuantityMT', 'HarvestedQuantityMT', 'QualityGrade', 'Remarks'],
          GypsumEntries: ['FormationQuantityMT', 'CollectedQuantityMT', 'QualityGrade', 'Remarks'],
          ExpenseRegister: ['Amount', 'Description', 'Remarks'],
        };
        const allowedCols = WHITELIST[app.ModuleName] || [];
        const setClauses = [`Status = 'APPROVED'`, `UpdatedAt = SYSUTCDATETIME()`];
        const updReq = new s.Request(tx).input('RecordId', s.Int, app.RecordId);

        let idx = 0;
        for (const [col, val] of Object.entries(changes)) {
          if (allowedCols.includes(col)) {
            const pName = `P${idx++}`;
            setClauses.push(`${col} = @${pName}`);
            if (typeof val === 'number') {
              updReq.input(pName, s.Decimal(16, 3), val);
            } else {
              updReq.input(pName, s.NVarChar(500), val !== null ? String(val) : null);
            }
          }
        }

        const updatedRes = await updReq.query(`
          UPDATE dbo.${meta.table} SET ${setClauses.join(', ')} OUTPUT INSERTED.* WHERE ${meta.pk} = @RecordId
        `);
        const updatedRow = updatedRes.recordset[0];

        // Reconcile stock delta if SaltProduction or GypsumEntries quantity changed
        if (app.ModuleName === 'SaltProduction' && changes.ProductionQuantityMT !== undefined) {
          const diff = Number(changes.ProductionQuantityMT) - Number(prev.ProductionQuantityMT);
          if (Math.abs(diff) > 0.0001) {
            await applyStockMovement({
              transaction: tx,
              productId: prev.ProductId,
              saltpanId: prev.SaltpanId,
              transactionType: diff > 0 ? 'ADJUSTMENT_IN' : 'ADJUSTMENT_OUT',
              quantityMT: Math.abs(diff),
              referenceType: 'SaltProductionCorrection',
              referenceId: prev.SaltProductionId,
              reason: `Authorized correction: ${app.CorrectionReason}`,
              userId: req.user.userId,
              approvedBy: req.user.userId,
            });
          }
        } else if (app.ModuleName === 'GypsumEntries' && changes.CollectedQuantityMT !== undefined) {
          const diff = Number(changes.CollectedQuantityMT) - Number(prev.CollectedQuantityMT);
          if (Math.abs(diff) > 0.0001) {
            const gypProd = await new s.Request(tx).query(`SELECT TOP 1 ProductId FROM dbo.Products WHERE Category = 'GYPSUM' AND IsActive = 1`);
            if (gypProd.recordset[0]) {
              await applyStockMovement({
                transaction: tx,
                productId: gypProd.recordset[0].ProductId,
                saltpanId: prev.SaltpanId || null,
                transactionType: diff > 0 ? 'ADJUSTMENT_IN' : 'ADJUSTMENT_OUT',
                quantityMT: Math.abs(diff),
                referenceType: 'GypsumCorrection',
                referenceId: prev.GypsumEntryId,
                reason: `Authorized correction: ${app.CorrectionReason}`,
                userId: req.user.userId,
                approvedBy: req.user.userId,
              });
            }
          }
        }

        await createNotification({
        transaction: tx,
        roleTarget: 'MD',
        title: `${app.ModuleName} Approved`,
        message: `${app.ModuleName} #${app.RecordId} approved by ${req.user.fullName} and mapped to MD Dashboard.`,
        notificationType: 'APPROVAL',
        relatedModule: app.ModuleName,
        relatedRecordId: app.RecordId,
      });

      await logAudit({
          transaction: tx,
          userId: req.user.userId,
          username: req.user.username,
          action: 'CORRECTION_APPROVED',
          module: app.ModuleName,
          recordId: app.RecordId,
          previousValue: prev,
          newValue: updatedRow,
          changeReason: `${app.CorrectionReason} | ${comments || ''}`,
          ipAddress: req.clientIp,
        });
      } else {
        // Restore APPROVED status without applying changes
        await new s.Request(tx)
          .input('RecordId', s.Int, app.RecordId)
          .query(`UPDATE dbo.${meta.table} SET Status = 'APPROVED', UpdatedAt = SYSUTCDATETIME() WHERE ${meta.pk} = @RecordId`);

        await createNotification({
        transaction: tx,
        roleTarget: 'MD',
        title: `${app.ModuleName} Approved`,
        message: `${app.ModuleName} #${app.RecordId} approved by ${req.user.fullName} and mapped to MD Dashboard.`,
        notificationType: 'APPROVAL',
        relatedModule: app.ModuleName,
        relatedRecordId: app.RecordId,
      });

      await logAudit({
          transaction: tx,
          userId: req.user.userId,
          username: req.user.username,
          action: 'CORRECTION_REJECTED',
          module: app.ModuleName,
          recordId: app.RecordId,
          changeReason: comments || 'Correction request rejected',
          ipAddress: req.clientIp,
        });
      }

      if (app.ModuleName === 'SaltProduction') {
        const spRes = await new s.Request(tx).input('RecordId', s.Int, app.RecordId).query(`SELECT Remarks FROM dbo.SaltProduction WHERE SaltProductionId = @RecordId`);
        const m = String(spRes.recordset[0]?.Remarks || '').match(/Mapped from Pan Data \(#(\d+)\)/);
        if (m) {
          await new s.Request(tx)
            .input('PanEntryId', s.Int, parseInt(m[1], 10))
            .input('UserId', s.Int, req.user.userId)
            .input('Reason', s.NVarChar(500), reason)
            .query(`UPDATE dbo.PanDailyEntries SET ApprovalStatus = 'REJECTED', ValidationStatus = 'REJECTED', ApprovedBy = @UserId, ApprovedAt = SYSUTCDATETIME(), ManagerRemarks = @Reason, UpdatedAt = SYSUTCDATETIME() WHERE PanEntryId = @PanEntryId`);
        }
      }
      if (app.ModuleName === 'GypsumEntries') {
        const gRes = await new s.Request(tx).input('RecordId', s.Int, app.RecordId).query(`SELECT Remarks FROM dbo.GypsumEntries WHERE GypsumEntryId = @RecordId`);
        const gm = String(gRes.recordset[0]?.Remarks || '').match(/Mapped from Pan Data \(#(\d+)\)/);
        if (gm) {
          await new s.Request(tx)
            .input('PanEntryId', s.Int, parseInt(gm[1], 10))
            .input('UserId', s.Int, req.user.userId)
            .input('Reason', s.NVarChar(500), reason)
            .query(`UPDATE dbo.PanDailyEntries SET ApprovalStatus = 'REJECTED', ValidationStatus = 'REJECTED', ApprovedBy = @UserId, ApprovedAt = SYSUTCDATETIME(), ManagerRemarks = @Reason, UpdatedAt = SYSUTCDATETIME() WHERE PanEntryId = @PanEntryId`);
        }
      }
      await new s.Request(tx)
        .input('Id', s.Int, id)
        .input('UserId', s.Int, req.user.userId)
        .query(`
          UPDATE dbo.Approvals
          SET CurrentStatus = 'APPROVED', ActionBy = @UserId, ActionAt = SYSUTCDATETIME(), UpdatedAt = SYSUTCDATETIME()
          WHERE ApprovalId = @Id
        `);

      await new s.Request(tx)
        .input('ApprovalId', s.Int, id)
        .input('Action', s.NVarChar(40), decision === 'APPROVE' ? 'CORRECTION_APPROVED' : 'CORRECTION_REJECTED')
        .input('ActionBy', s.Int, req.user.userId)
        .input('Comments', s.NVarChar(500), comments || app.CorrectionReason)
        .query(`
          INSERT INTO dbo.ApprovalHistory (ApprovalId, Action, FromStatus, ToStatus, ActionBy, Comments)
          VALUES (@ApprovalId, @Action, 'CORRECTION_REQUESTED', 'APPROVED', @ActionBy, @Comments)
        `);
    });

    res.json({ success: true, message: `Correction ${decision === 'APPROVE' ? 'authorized and applied' : 'rejected'}` });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  listApprovals,
  listPendingApprovals,
  getApprovalDetail,
  approveRecord,
  rejectRecord,
  requestCorrection,
  authorizeCorrection,
};
