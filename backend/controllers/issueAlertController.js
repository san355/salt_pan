const { executeQuery, withTransaction, sql } = require('../config/db');
const ApiError = require('../utils/apiError');
const { logAudit } = require('../utils/auditLogger');
const { triggerAlert, retryPendingAlerts } = require('../services/alertService');

const ALLOWED_TRANSITIONS = {
  OPEN: ['UNDER_REVIEW', 'ASSIGNED'],
  UNDER_REVIEW: ['ASSIGNED', 'IN_PROGRESS'],
  ASSIGNED: ['IN_PROGRESS', 'RESOLVED'],
  IN_PROGRESS: ['RESOLVED'],
  RESOLVED: ['VERIFIED', 'IN_PROGRESS'], // Manager/MD verifies or sends back
  VERIFIED: ['CLOSED'],
  CLOSED: [],
};

// ============================================================================
// ISSUES & CORRECTIVE ACTIONS
// ============================================================================
async function listIssues(req, res, next) {
  try {
    const siteId = req.query.siteId ? parseInt(req.query.siteId, 10) : null;
    const severity = req.query.severity || null;
    const status = req.query.status || null;
    const panId = req.query.panId ? parseInt(req.query.panId, 10) : null;

    const r = await executeQuery(
      `SELECT i.*, st.SiteCode, st.SiteName, a.AreaName, p.PanCode, p.PanName,
              rep.FullName AS ReportedByName, asg.FullName AS AssignedToName,
              ver.FullName AS VerifiedByName
       FROM dbo.Issues i
       INNER JOIN dbo.Sites st ON st.SiteId = i.SiteId
       LEFT JOIN dbo.Areas a ON a.AreaId = i.AreaId
       LEFT JOIN dbo.Pans p ON p.PanId = i.PanId
       INNER JOIN dbo.Users rep ON rep.UserId = i.ReportedBy
       LEFT JOIN dbo.Users asg ON asg.UserId = i.AssignedToUserId
       LEFT JOIN dbo.Users ver ON ver.UserId = i.VerifiedBy
       WHERE (@SiteId IS NULL OR i.SiteId = @SiteId)
         AND (@PanId IS NULL OR i.PanId = @PanId)
         AND (@Severity IS NULL OR i.Severity = @Severity)
         AND (@Status IS NULL OR i.Status = @Status)
       ORDER BY
         CASE i.Severity WHEN 'CRITICAL' THEN 1 WHEN 'HIGH' THEN 2 WHEN 'MEDIUM' THEN 3 ELSE 4 END,
         i.CreatedAt DESC`,
      [
        { name: 'SiteId', type: sql.Int, value: siteId },
        { name: 'PanId', type: sql.Int, value: panId },
        { name: 'Severity', type: sql.NVarChar(20), value: severity },
        { name: 'Status', type: sql.NVarChar(25), value: status },
      ]
    );
    res.json({ success: true, data: r.recordset });
  } catch (err) {
    next(err);
  }
}

async function getIssueDetail(req, res, next) {
  try {
    const id = parseInt(req.params.id, 10);
    const iRes = await executeQuery(
      `SELECT i.*, st.SiteCode, st.SiteName, a.AreaName, p.PanCode, p.PanName,
              rep.FullName AS ReportedByName, asg.FullName AS AssignedToName, ver.FullName AS VerifiedByName
       FROM dbo.Issues i
       INNER JOIN dbo.Sites st ON st.SiteId = i.SiteId
       LEFT JOIN dbo.Areas a ON a.AreaId = i.AreaId
       LEFT JOIN dbo.Pans p ON p.PanId = i.PanId
       INNER JOIN dbo.Users rep ON rep.UserId = i.ReportedBy
       LEFT JOIN dbo.Users asg ON asg.UserId = i.AssignedToUserId
       LEFT JOIN dbo.Users ver ON ver.UserId = i.VerifiedBy
       WHERE i.IssueId = @Id`,
      [{ name: 'Id', type: sql.Int, value: id }]
    );
    if (!iRes.recordset[0]) throw new ApiError(404, 'Issue not found');

    const histRes = await executeQuery(
      `SELECT ih.*, u.FullName AS ActionByName
       FROM dbo.IssueHistory ih
       INNER JOIN dbo.Users u ON u.UserId = ih.ActionBy
       WHERE ih.IssueId = @Id
       ORDER BY ih.ActionAt ASC`,
      [{ name: 'Id', type: sql.Int, value: id }]
    );

    const tasksRes = await executeQuery(
      `SELECT * FROM dbo.MaintenanceTasks WHERE IssueId = @Id ORDER BY TaskId DESC`,
      [{ name: 'Id', type: sql.Int, value: id }]
    );

    res.json({
      success: true,
      data: {
        issue: iRes.recordset[0],
        history: histRes.recordset,
        maintenanceTasks: tasksRes.recordset,
      },
    });
  } catch (err) {
    next(err);
  }
}

async function createIssue(req, res, next) {
  try {
    const b = req.body;
    const created = await withTransaction(async (tx, s) => {
      const seqRes = await new s.Request(tx).query(`SELECT ISNULL(MAX(IssueId), 0) + 1 AS NextId FROM dbo.Issues`);
      const issueCode = `ISS-${new Date().getFullYear()}-${String(seqRes.recordset[0].NextId).padStart(4, '0')}`;

      const ins = await new s.Request(tx)
        .input('IssueCode', s.NVarChar(30), issueCode)
        .input('Title', s.NVarChar(200), b.title)
        .input('Description', s.NVarChar(800), b.description)
        .input('Category', s.NVarChar(50), b.category || 'OPERATIONAL')
        .input('Severity', s.NVarChar(20), b.severity || 'MEDIUM')
        .input('SiteId', s.Int, b.siteId)
        .input('AreaId', s.Int, b.areaId || null)
        .input('SectionId', s.Int, b.sectionId || null)
        .input('PanId', s.Int, b.panId || null)
        .input('SourceType', s.NVarChar(30), b.sourceType || 'MANUAL')
        .input('ReportedBy', s.Int, req.user.userId)
        .input('DueDate', s.Date, b.dueDate || null)
        .input('BeforePhotoUrl', s.NVarChar(300), b.beforePhotoUrl || null)
        .query(`
          INSERT INTO dbo.Issues
            (IssueCode, Title, Description, Category, Severity, SiteId, AreaId, SectionId, PanId, SourceType, Status, ReportedBy, DueDate, BeforePhotoUrl)
          OUTPUT INSERTED.*
          VALUES
            (@IssueCode, @Title, @Description, @Category, @Severity, @SiteId, @AreaId, @SectionId, @PanId, @SourceType, 'OPEN', @ReportedBy, @DueDate, @BeforePhotoUrl)
        `);
      const issue = ins.recordset[0];

      await new s.Request(tx)
        .input('IssueId', s.Int, issue.IssueId)
        .input('ActionBy', s.Int, req.user.userId)
        .query(`INSERT INTO dbo.IssueHistory (IssueId, FromStatus, ToStatus, ActionBy, Comments) VALUES (@IssueId, NULL, 'OPEN', @ActionBy, 'Issue reported')`);

      if (['HIGH', 'CRITICAL'].includes(issue.Severity)) {
        await triggerAlert({
          transaction: tx,
          alertKey: `ISSUE_${issue.IssueId}`,
          alertType: issue.Severity === 'CRITICAL' ? 'CRITICAL_SAFETY' : 'MAINTENANCE_REQUIRED',
          severity: issue.Severity,
          siteId: issue.SiteId,
          areaId: issue.AreaId,
          panId: issue.PanId,
          title: `${issue.Severity} Issue: ${issue.IssueCode}`,
          message: issue.Title,
          sourceModule: 'Issues',
          sourceRecordId: issue.IssueId,
        });
      }

      await logAudit({ transaction: tx, userId: req.user.userId, username: req.user.username, action: 'CREATE', module: 'Issues', recordId: issue.IssueId, newValue: issue, ipAddress: req.clientIp });
      return issue;
    });

    res.status(201).json({ success: true, data: created });
  } catch (err) {
    next(err);
  }
}

async function transitionIssue(req, res, next) {
  try {
    const id = parseInt(req.params.id, 10);
    const { nextStatus, assignedToUserId = null, resolutionNotes = null, afterPhotoUrl = null, comments = null } = req.body;

    const updated = await withTransaction(async (tx, s) => {
      const oldRes = await new s.Request(tx).input('Id', s.Int, id).query(`SELECT * FROM dbo.Issues WITH (UPDLOCK) WHERE IssueId = @Id`);
      const prev = oldRes.recordset[0];
      if (!prev) throw new ApiError(404, 'Issue not found');

      const allowed = ALLOWED_TRANSITIONS[prev.Status] || [];
      if (!allowed.includes(nextStatus)) {
        throw new ApiError(400, `Cannot transition issue from ${prev.Status} to ${nextStatus}`);
      }

      // Enforce Manager/MD role for verification & closure
      if (['VERIFIED', 'CLOSED', 'UNDER_REVIEW', 'ASSIGNED'].includes(nextStatus) && req.user.role !== 'MANAGER') {
        throw new ApiError(403, `Role ${req.user.role} cannot perform ${nextStatus} action. Manager verification is required.`);
      }
      if (nextStatus === 'CLOSED' && !prev.VerifiedBy) {
        throw new ApiError(400, 'Manager verification is required before closing an issue');
      }

      const upd = await new s.Request(tx)
        .input('Id', s.Int, id)
        .input('Status', s.NVarChar(25), nextStatus)
        .input('AssignedTo', s.Int, assignedToUserId ?? prev.AssignedToUserId)
        .input('Notes', s.NVarChar(600), resolutionNotes ?? prev.ResolutionNotes)
        .input('AfterPhoto', s.NVarChar(300), afterPhotoUrl ?? prev.AfterPhotoUrl)
        .input('VerifiedBy', s.Int, nextStatus === 'VERIFIED' ? req.user.userId : prev.VerifiedBy)
        .input('VerifiedAt', s.DateTime2(3), nextStatus === 'VERIFIED' ? new Date() : prev.VerifiedAt)
        .input('ClosedBy', s.Int, nextStatus === 'CLOSED' ? req.user.userId : prev.ClosedBy)
        .input('ClosedAt', s.DateTime2(3), nextStatus === 'CLOSED' ? new Date() : prev.ClosedAt)
        .query(`
          UPDATE dbo.Issues
          SET Status=@Status, AssignedToUserId=@AssignedTo, ResolutionNotes=@Notes, AfterPhotoUrl=@AfterPhoto,
              VerifiedBy=@VerifiedBy, VerifiedAt=@VerifiedAt, ClosedBy=@ClosedBy, ClosedAt=@ClosedAt, UpdatedAt=SYSUTCDATETIME()
          OUTPUT INSERTED.*
          WHERE IssueId = @Id
        `);

      await new s.Request(tx)
        .input('IssueId', s.Int, id)
        .input('FromStatus', s.NVarChar(25), prev.Status)
        .input('ToStatus', s.NVarChar(25), nextStatus)
        .input('ActionBy', s.Int, req.user.userId)
        .input('Comments', s.NVarChar(500), comments || resolutionNotes || `Moved to ${nextStatus}`)
        .query(`INSERT INTO dbo.IssueHistory (IssueId, FromStatus, ToStatus, ActionBy, Comments) VALUES (@IssueId, @FromStatus, @ToStatus, @ActionBy, @Comments)`);

      await logAudit({ transaction: tx, userId: req.user.userId, username: req.user.username, action: 'ISSUE_TRANSITION', module: 'Issues', recordId: id, previousValue: { Status: prev.Status }, newValue: { Status: nextStatus }, changeReason: comments, ipAddress: req.clientIp });
      return upd.recordset[0];
    });

    res.json({ success: true, data: updated });
  } catch (err) {
    next(err);
  }
}

// ============================================================================
// MAINTENANCE TASKS (LINKED TO ISSUES / PANS)
// ============================================================================
async function listMaintenanceTasks(req, res, next) {
  try {
    const r = await executeQuery(`
      SELECT mt.*, i.IssueCode, i.Title AS IssueTitle, p.PanCode, st.SiteCode, st.SiteName, u.FullName AS AssignedUserName
      FROM dbo.MaintenanceTasks mt
      LEFT JOIN dbo.Issues i ON i.IssueId = mt.IssueId
      LEFT JOIN dbo.Pans p ON p.PanId = mt.PanId
      INNER JOIN dbo.Sites st ON st.SiteId = mt.SiteId
      LEFT JOIN dbo.Users u ON u.UserId = mt.AssignedToUserId
      ORDER BY mt.CreatedAt DESC
    `);
    res.json({ success: true, data: r.recordset });
  } catch (err) {
    next(err);
  }
}

async function createMaintenanceTask(req, res, next) {
  try {
    const b = req.body;
    const created = await withTransaction(async (tx, s) => {
      const ins = await new s.Request(tx)
        .input('IssueId', s.Int, b.issueId || null)
        .input('EquipmentId', s.Int, b.equipmentId || null)
        .input('PanId', s.Int, b.panId || null)
        .input('SiteId', s.Int, b.siteId)
        .input('Title', s.NVarChar(200), b.title)
        .input('Description', s.NVarChar(500), b.description || null)
        .input('Priority', s.NVarChar(20), b.priority || 'MEDIUM')
        .input('AssignedToName', s.NVarChar(120), b.assignedToName || null)
        .input('AssignedToUserId', s.Int, b.assignedToUserId || null)
        .input('ScheduledDate', s.Date, b.scheduledDate || null)
        .input('CostINR', s.Decimal(14, 2), Number(b.costINR || 0))
        .input('Status', s.NVarChar(25), b.assignedToName || b.assignedToUserId ? 'ASSIGNED' : 'OPEN')
        .input('CreatedBy', s.Int, req.user.userId)
        .query(`
          INSERT INTO dbo.MaintenanceTasks
            (IssueId, EquipmentId, PanId, SiteId, Title, Description, Priority, AssignedToName, AssignedToUserId, ScheduledDate, CostINR, Status, CreatedBy)
          OUTPUT INSERTED.*
          VALUES
            (@IssueId, @EquipmentId, @PanId, @SiteId, @Title, @Description, @Priority, @AssignedToName, @AssignedToUserId, @ScheduledDate, @CostINR, @Status, @CreatedBy)
        `);
      await logAudit({ transaction: tx, userId: req.user.userId, username: req.user.username, action: 'CREATE', module: 'MaintenanceTasks', recordId: ins.recordset[0].TaskId, newValue: ins.recordset[0], ipAddress: req.clientIp });
      return ins.recordset[0];
    });
    res.status(201).json({ success: true, data: created });
  } catch (err) {
    next(err);
  }
}

async function updateMaintenanceTaskStatus(req, res, next) {
  try {
    const id = parseInt(req.params.id, 10);
    const { status, costINR = null } = req.body;
    await executeQuery(
      `UPDATE dbo.MaintenanceTasks
       SET Status = @Status,
           CostINR = ISNULL(@CostINR, CostINR),
           CompletedDate = CASE WHEN @Status = 'COMPLETED' THEN CAST(GETDATE() AS DATE) ELSE CompletedDate END,
           VerifiedBy = CASE WHEN @Status = 'VERIFIED' THEN @UserId ELSE VerifiedBy END,
           UpdatedAt = SYSUTCDATETIME()
       WHERE TaskId = @Id`,
      [
        { name: 'Id', type: sql.Int, value: id },
        { name: 'Status', type: sql.NVarChar(25), value: status },
        { name: 'CostINR', type: sql.Decimal(14, 2), value: costINR !== null ? Number(costINR) : null },
        { name: 'UserId', type: sql.Int, value: req.user.userId },
      ]
    );
    res.json({ success: true, message: 'Maintenance task updated' });
  } catch (err) {
    next(err);
  }
}

// ============================================================================
// ALERTS & DELIVERY TRACKING
// ============================================================================
async function listAlerts(req, res, next) {
  try {
    const severity = req.query.severity || null;
    const status = req.query.status || null;
    const siteId = req.query.siteId ? parseInt(req.query.siteId, 10) : null;
    const r = await executeQuery(
      `SELECT al.*, st.SiteCode, st.SiteName, a.AreaName, p.PanCode, p.PanName, u.FullName AS AcknowledgedByName
       FROM dbo.AlertEvents al
       LEFT JOIN dbo.Sites st ON st.SiteId = al.SiteId
       LEFT JOIN dbo.Areas a ON a.AreaId = al.AreaId
       LEFT JOIN dbo.Pans p ON p.PanId = al.PanId
       LEFT JOIN dbo.Users u ON u.UserId = al.AcknowledgedBy
       WHERE (@Severity IS NULL OR al.Severity = @Severity)
         AND (@Status IS NULL OR al.DeliveryStatus = @Status)
         AND (@SiteId IS NULL OR al.SiteId = @SiteId)
       ORDER BY
         CASE WHEN al.DeliveryStatus = 'ACKNOWLEDGED' THEN 1 ELSE 0 END,
         CASE al.Severity WHEN 'CRITICAL' THEN 1 WHEN 'HIGH' THEN 2 WHEN 'MEDIUM' THEN 3 ELSE 4 END,
         al.CreatedAt DESC`,
      [
        { name: 'Severity', type: sql.NVarChar(20), value: severity },
        { name: 'Status', type: sql.NVarChar(20), value: status },
        { name: 'SiteId', type: sql.Int, value: siteId },
      ]
    );
    res.json({ success: true, data: r.recordset });
  } catch (err) {
    next(err);
  }
}

async function acknowledgeAlert(req, res, next) {
  try {
    const id = parseInt(req.params.id, 10);
    await executeQuery(
      `UPDATE dbo.AlertEvents
       SET DeliveryStatus = 'ACKNOWLEDGED', AcknowledgedBy = @UserId, AcknowledgedAt = SYSUTCDATETIME(), UpdatedAt = SYSUTCDATETIME()
       WHERE AlertId = @Id`,
      [
        { name: 'Id', type: sql.BigInt, value: id },
        { name: 'UserId', type: sql.Int, value: req.user.userId },
      ]
    );
    res.json({ success: true, message: 'Alert acknowledged' });
  } catch (err) {
    next(err);
  }
}

async function retryAlertsEndpoint(req, res, next) {
  try {
    await retryPendingAlerts();
    res.json({ success: true, message: 'Pending alert retries processed' });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  listIssues,
  getIssueDetail,
  createIssue,
  transitionIssue,
  listMaintenanceTasks,
  createMaintenanceTask,
  updateMaintenanceTaskStatus,
  listAlerts,
  acknowledgeAlert,
  retryAlertsEndpoint,
};
