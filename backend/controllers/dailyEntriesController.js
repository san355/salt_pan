const { executeQuery, withTransaction, sql } = require('../config/db');
const ApiError = require('../utils/apiError');
const { logAudit } = require('../utils/auditLogger');
const { createNotification } = require('../utils/notificationHelper');
const { parsePagination, paginatedResponse } = require('../utils/queryPagination');
const { getSaltpanScopeFilter, hasSaltpanAccess } = require('../middleware/rbac');
const { ENTRY_STATUS, LOCKED_STATUSES } = require('../models/constants');

async function listDailyEntries(req, res, next) {
  try {
    const { page, limit, offset } = parsePagination(req.query);
    const scope = getSaltpanScopeFilter(req.user, 'de.SaltpanId');
    const conds = [scope.clause];
    const params = [
      { name: 'Offset', type: sql.Int, value: offset },
      { name: 'Limit', type: sql.Int, value: limit },
    ];

    if (req.query.saltpanId) {
      conds.push('de.SaltpanId = @SaltpanId');
      params.push({ name: 'SaltpanId', type: sql.Int, value: parseInt(req.query.saltpanId, 10) });
    }
    if (req.query.status) {
      conds.push('de.Status = @Status');
      params.push({ name: 'Status', type: sql.NVarChar(30), value: req.query.status });
    }
    if (req.query.startDate) {
      conds.push('de.EntryDate >= @StartDate');
      params.push({ name: 'StartDate', type: sql.Date, value: req.query.startDate });
    }
    if (req.query.endDate) {
      conds.push('de.EntryDate <= @EndDate');
      params.push({ name: 'EndDate', type: sql.Date, value: req.query.endDate });
    }

    const whereSql = conds.join(' AND ');
    const countRes = await executeQuery(`SELECT COUNT(*) AS Total FROM dbo.DailyEntries de WHERE ${whereSql}`, params);
    const rowsRes = await executeQuery(
      `SELECT de.*, s.PanNumber, s.PanName, s.AreaAcres, s.AreaHectares,
              u.FullName AS SupervisorName,
              v.FullName AS VerifiedByName,
              a.FullName AS ApprovedByName
       FROM dbo.DailyEntries de
       INNER JOIN dbo.Saltpans s ON s.SaltpanId = de.SaltpanId
       INNER JOIN dbo.Users u ON u.UserId = de.SupervisorId
       LEFT JOIN dbo.Users v ON v.UserId = de.VerifiedBy
       LEFT JOIN dbo.Users a ON a.UserId = de.ApprovedBy
       WHERE ${whereSql}
       ORDER BY de.EntryDate DESC, s.PanNumber
       OFFSET @Offset ROWS FETCH NEXT @Limit ROWS ONLY`,
      params
    );

    res.json(paginatedResponse(rowsRes.recordset, countRes.recordset[0].Total, page, limit));
  } catch (err) {
    next(err);
  }
}

async function getDailyEntry(req, res, next) {
  try {
    const id = parseInt(req.params.id, 10);
    const r = await executeQuery(
      `SELECT de.*, s.PanNumber, s.PanName, s.AreaAcres, s.AreaHectares,
              u.FullName AS SupervisorName, v.FullName AS VerifiedByName, a.FullName AS ApprovedByName
       FROM dbo.DailyEntries de
       INNER JOIN dbo.Saltpans s ON s.SaltpanId = de.SaltpanId
       INNER JOIN dbo.Users u ON u.UserId = de.SupervisorId
       LEFT JOIN dbo.Users v ON v.UserId = de.VerifiedBy
       LEFT JOIN dbo.Users a ON a.UserId = de.ApprovedBy
       WHERE de.DailyEntryId = @Id`,
      [{ name: 'Id', type: sql.Int, value: id }]
    );
    const entry = r.recordset[0];
    if (!entry) throw new ApiError(404, 'Daily entry not found');
    if (!hasSaltpanAccess(req.user, entry.SaltpanId)) throw new ApiError(403, 'Access denied for this saltpan');
    res.json({ success: true, data: entry });
  } catch (err) {
    next(err);
  }
}

async function createDailyEntry(req, res, next) {
  try {
    const b = req.body;
    if (!hasSaltpanAccess(req.user, b.saltpanId)) {
      throw new ApiError(403, 'You are not assigned to this saltpan');
    }

    const initialStatus = b.submitImmediately ? ENTRY_STATUS.SUBMITTED : ENTRY_STATUS.DRAFT;

    const created = await withTransaction(async (tx, s) => {
      if (b.idempotencyKey) {
        const dup = await new s.Request(tx)
          .input('Key', s.NVarChar(80), b.idempotencyKey)
          .query(`SELECT * FROM dbo.DailyEntries WHERE IdempotencyKey = @Key`);
        if (dup.recordset[0]) return dup.recordset[0];
      }

      const panRes = await new s.Request(tx)
        .input('SaltpanId', s.Int, b.saltpanId)
        .query(`SELECT PanNumber, PanName FROM dbo.Saltpans WHERE SaltpanId = @SaltpanId AND IsActive = 1`);
      const pan = panRes.recordset[0];
      if (!pan) throw new ApiError(404, 'Saltpan not found');

      const dupDaily = await new s.Request(tx)
        .input('EntryDate', s.Date, b.entryDate)
        .input('SaltpanId', s.Int, b.saltpanId)
        .input('Shift', s.NVarChar(20), b.shift)
        .query(`
          SELECT TOP 1 DailyEntryId FROM dbo.DailyEntries
          WHERE EntryDate = @EntryDate AND SaltpanId = @SaltpanId AND Shift = @Shift AND Status <> 'REJECTED'
        `);
      if (dupDaily.recordset[0]) {
        throw new ApiError(409, `Duplicate entry blocked: Daily report already exists for ${pan.PanNumber} (${b.shift} shift) on ${b.entryDate}`);
      }

      const ins = await new s.Request(tx)
        .input('EntryDate', s.Date, b.entryDate)
        .input('SaltpanId', s.Int, b.saltpanId)
        .input('Shift', s.NVarChar(20), b.shift)
        .input('SupervisorId', s.Int, req.user.userId)
        .input('PansInOperation', s.Int, b.pansInOperation)
        .input('RawSeawaterReceivedKL', s.Decimal(14, 2), b.rawSeawaterReceivedKL)
        .input('WaterLevelCm', s.Decimal(10, 2), b.waterLevelCm)
        .input('BrineDensityBe', s.Decimal(6, 2), b.brineDensityBe)
        .input('GypsumFormationObserved', s.Bit, b.gypsumFormationObserved ? 1 : 0)
        .input('GypsumFormationRemarks', s.NVarChar(300), b.gypsumFormationRemarks || null)
        .input('SaltProductionMT', s.Decimal(14, 3), b.saltProductionMT)
        .input('GypsumCollectedMT', s.Decimal(14, 3), b.gypsumCollectedMT)
        .input('WeatherCondition', s.NVarChar(60), b.weatherCondition || null)
        .input('RainfallMm', s.Decimal(8, 2), b.rainfallMm)
        .input('WaterLeakageNotes', s.NVarChar(300), b.waterLeakageNotes || null)
        .input('PumpBreakdownNotes', s.NVarChar(300), b.pumpBreakdownNotes || null)
        .input('LabourIssuesNotes', s.NVarChar(300), b.labourIssuesNotes || null)
        .input('MaintenanceRequiredNotes', s.NVarChar(300), b.maintenanceRequiredNotes || null)
        .input('OtherObservations', s.NVarChar(500), b.otherObservations || null)
        .input('TomorrowsPlan', s.NVarChar(500), b.tomorrowsPlan || null)
        .input('Status', s.NVarChar(30), initialStatus)
        .input('SubmittedAt', s.DateTime2(3), b.submitImmediately ? new Date() : null)
        .input('IdempotencyKey', s.NVarChar(80), b.idempotencyKey || null)
        .query(`
          INSERT INTO dbo.DailyEntries
            (EntryDate, SaltpanId, Shift, SupervisorId, PansInOperation, RawSeawaterReceivedKL, WaterLevelCm, BrineDensityBe,
             GypsumFormationObserved, GypsumFormationRemarks, SaltProductionMT, GypsumCollectedMT, WeatherCondition, RainfallMm,
             WaterLeakageNotes, PumpBreakdownNotes, LabourIssuesNotes, MaintenanceRequiredNotes, OtherObservations, TomorrowsPlan,
             Status, SubmittedAt, IdempotencyKey)
          OUTPUT INSERTED.*
          VALUES
            (@EntryDate, @SaltpanId, @Shift, @SupervisorId, @PansInOperation, @RawSeawaterReceivedKL, @WaterLevelCm, @BrineDensityBe,
             @GypsumFormationObserved, @GypsumFormationRemarks, @SaltProductionMT, @GypsumCollectedMT, @WeatherCondition, @RainfallMm,
             @WaterLeakageNotes, @PumpBreakdownNotes, @LabourIssuesNotes, @MaintenanceRequiredNotes, @OtherObservations, @TomorrowsPlan,
             @Status, @SubmittedAt, @IdempotencyKey)
        `);
      const entry = ins.recordset[0];

      if (b.submitImmediately) {
        const appRes = await new s.Request(tx)
          .input('ModuleName', s.NVarChar(50), 'DailyEntries')
          .input('RecordId', s.Int, entry.DailyEntryId)
          .input('DailyEntryId', s.Int, entry.DailyEntryId)
          .input('SaltpanId', s.Int, b.saltpanId)
          .input('SubmittedBy', s.Int, req.user.userId)
          .query(`
            INSERT INTO dbo.Approvals (ModuleName, RecordId, DailyEntryId, SaltpanId, SubmittedBy, CurrentStatus)
            OUTPUT INSERTED.ApprovalId
            VALUES (@ModuleName, @RecordId, @DailyEntryId, @SaltpanId, @SubmittedBy, 'SUBMITTED')
          `);

        await new s.Request(tx)
          .input('ApprovalId', s.Int, appRes.recordset[0].ApprovalId)
          .input('ActionBy', s.Int, req.user.userId)
          .query(`
            INSERT INTO dbo.ApprovalHistory (ApprovalId, Action, FromStatus, ToStatus, ActionBy, Comments)
            VALUES (@ApprovalId, 'SUBMITTED', 'DRAFT', 'SUBMITTED', @ActionBy, 'Submitted daily operational report')
          `);

        await createNotification({
          transaction: tx,
          roleTarget: 'MANAGER',
          title: `Daily Report Submitted (${pan.PanNumber})`,
          message: `${req.user.fullName} submitted daily entry for ${pan.PanNumber} (${b.entryDate}).`,
          notificationType: 'PENDING_VERIFICATION',
          relatedModule: 'DailyEntries',
          relatedRecordId: entry.DailyEntryId,
        });
      }

      await logAudit({
        transaction: tx,
        userId: req.user.userId,
        username: req.user.username,
        action: b.submitImmediately ? 'SUBMIT' : 'CREATE_DRAFT',
        module: 'DailyEntries',
        recordId: entry.DailyEntryId,
        newValue: entry,
        ipAddress: req.clientIp,
      });

      return entry;
    });

    res.status(201).json({ success: true, data: created });
  } catch (err) {
    next(err);
  }
}

async function updateDailyEntry(req, res, next) {
  try {
    const id = parseInt(req.params.id, 10);
    const b = req.body;

    const updated = await withTransaction(async (tx, s) => {
      const oldRes = await new s.Request(tx).input('Id', s.Int, id).query(`SELECT * FROM dbo.DailyEntries WHERE DailyEntryId = @Id`);
      const prev = oldRes.recordset[0];
      if (!prev) throw new ApiError(404, 'Daily entry not found');
      if (!hasSaltpanAccess(req.user, prev.SaltpanId)) throw new ApiError(403, 'Access denied for this saltpan');

      if (LOCKED_STATUSES.includes(prev.Status)) {
        throw new ApiError(403, 'Approved records are locked and cannot be edited directly. Submit a correction request instead.');
      }
      if (req.user.role === 'SUPERVISOR' && prev.SupervisorId !== req.user.userId) {
        throw new ApiError(403, 'Supervisors can only edit their own draft or rejected entries');
      }

      const nextStatus = b.submitImmediately ? ENTRY_STATUS.SUBMITTED : ENTRY_STATUS.DRAFT;

      const updRes = await new s.Request(tx)
        .input('Id', s.Int, id)
        .input('PansInOperation', s.Int, b.pansInOperation)
        .input('RawSeawaterReceivedKL', s.Decimal(14, 2), b.rawSeawaterReceivedKL)
        .input('WaterLevelCm', s.Decimal(10, 2), b.waterLevelCm)
        .input('BrineDensityBe', s.Decimal(6, 2), b.brineDensityBe)
        .input('GypsumFormationObserved', s.Bit, b.gypsumFormationObserved ? 1 : 0)
        .input('GypsumFormationRemarks', s.NVarChar(300), b.gypsumFormationRemarks || null)
        .input('SaltProductionMT', s.Decimal(14, 3), b.saltProductionMT)
        .input('GypsumCollectedMT', s.Decimal(14, 3), b.gypsumCollectedMT)
        .input('WeatherCondition', s.NVarChar(60), b.weatherCondition || null)
        .input('RainfallMm', s.Decimal(8, 2), b.rainfallMm)
        .input('WaterLeakageNotes', s.NVarChar(300), b.waterLeakageNotes || null)
        .input('PumpBreakdownNotes', s.NVarChar(300), b.pumpBreakdownNotes || null)
        .input('LabourIssuesNotes', s.NVarChar(300), b.labourIssuesNotes || null)
        .input('MaintenanceRequiredNotes', s.NVarChar(300), b.maintenanceRequiredNotes || null)
        .input('OtherObservations', s.NVarChar(500), b.otherObservations || null)
        .input('TomorrowsPlan', s.NVarChar(500), b.tomorrowsPlan || null)
        .input('Status', s.NVarChar(30), nextStatus)
        .input('SubmittedAt', s.DateTime2(3), b.submitImmediately ? new Date() : prev.SubmittedAt)
        .query(`
          UPDATE dbo.DailyEntries
          SET PansInOperation=@PansInOperation, RawSeawaterReceivedKL=@RawSeawaterReceivedKL, WaterLevelCm=@WaterLevelCm,
              BrineDensityBe=@BrineDensityBe, GypsumFormationObserved=@GypsumFormationObserved,
              GypsumFormationRemarks=@GypsumFormationRemarks, SaltProductionMT=@SaltProductionMT,
              GypsumCollectedMT=@GypsumCollectedMT, WeatherCondition=@WeatherCondition, RainfallMm=@RainfallMm,
              WaterLeakageNotes=@WaterLeakageNotes, PumpBreakdownNotes=@PumpBreakdownNotes,
              LabourIssuesNotes=@LabourIssuesNotes, MaintenanceRequiredNotes=@MaintenanceRequiredNotes,
              OtherObservations=@OtherObservations, TomorrowsPlan=@TomorrowsPlan,
              Status=@Status, SubmittedAt=@SubmittedAt, RejectionReason=NULL, UpdatedAt=SYSUTCDATETIME()
          OUTPUT INSERTED.*
          WHERE DailyEntryId = @Id
        `);

      if (b.submitImmediately) {
        const existingApp = await new s.Request(tx)
          .input('RecordId', s.Int, id)
          .query(`SELECT ApprovalId, CurrentStatus FROM dbo.Approvals WHERE ModuleName='DailyEntries' AND RecordId=@RecordId`);
        let approvalId;
        if (existingApp.recordset[0]) {
          approvalId = existingApp.recordset[0].ApprovalId;
          await new s.Request(tx)
            .input('ApprovalId', s.Int, approvalId)
            .query(`UPDATE dbo.Approvals SET CurrentStatus='SUBMITTED', SubmittedAt=SYSUTCDATETIME(), RejectionReason=NULL, UpdatedAt=SYSUTCDATETIME() WHERE ApprovalId=@ApprovalId`);
        } else {
          const appIns = await new s.Request(tx)
            .input('RecordId', s.Int, id)
            .input('SaltpanId', s.Int, prev.SaltpanId)
            .input('SubmittedBy', s.Int, req.user.userId)
            .query(`
              INSERT INTO dbo.Approvals (ModuleName, RecordId, DailyEntryId, SaltpanId, SubmittedBy, CurrentStatus)
              OUTPUT INSERTED.ApprovalId
              VALUES ('DailyEntries', @RecordId, @RecordId, @SaltpanId, @SubmittedBy, 'SUBMITTED')
            `);
          approvalId = appIns.recordset[0].ApprovalId;
        }
        await new s.Request(tx)
          .input('ApprovalId', s.Int, approvalId)
          .input('FromStatus', s.NVarChar(30), prev.Status)
          .input('ActionBy', s.Int, req.user.userId)
          .query(`
            INSERT INTO dbo.ApprovalHistory (ApprovalId, Action, FromStatus, ToStatus, ActionBy, Comments)
            VALUES (@ApprovalId, 'SUBMITTED', @FromStatus, 'SUBMITTED', @ActionBy, 'Submitted / Resubmitted daily entry')
          `);
        await createNotification({
          transaction: tx,
          roleTarget: 'MANAGER',
          title: 'Daily Report Resubmitted',
          message: `${req.user.fullName} submitted daily report #${id} for verification.`,
          notificationType: 'PENDING_VERIFICATION',
          relatedModule: 'DailyEntries',
          relatedRecordId: id,
        });
      }

      await logAudit({
        transaction: tx,
        userId: req.user.userId,
        username: req.user.username,
        action: 'UPDATE',
        module: 'DailyEntries',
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

module.exports = {
  listDailyEntries,
  getDailyEntry,
  createDailyEntry,
  updateDailyEntry,
};
