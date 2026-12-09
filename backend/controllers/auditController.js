const { executeQuery, withTransaction, sql } = require('../config/db');
const ApiError = require('../utils/apiError');
const { logAudit } = require('../utils/auditLogger');
const { triggerAlert } = require('../services/alertService');
const { round } = require('../utils/calculations');

function getIsoWeekKey(date = new Date()) {
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil((((d - yearStart) / 86400000) + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

async function generateWeeklyAssignmentsInternal(weekKey = getIsoWeekKey()) {
  const due = new Date();
  due.setDate(due.getDate() + 4);
  const dueDate = due.toISOString().slice(0, 10);

  const res = await executeQuery(
    `INSERT INTO dbo.AuditAssignments (ScheduleId, TemplateId, SiteId, AreaId, SectionId, PanId, WeekKey, DueDate, AssignedSupervisorId, Status)
     OUTPUT INSERTED.AssignmentId
     SELECT sch.ScheduleId, sch.TemplateId, sch.SiteId, sch.AreaId, sch.SectionId, sch.PanId, @WeekKey, @DueDate,
            ISNULL(sch.AssignedSupervisorId, p.SupervisorId), 'PENDING'
     FROM dbo.AuditSchedules sch
     INNER JOIN dbo.Pans p ON p.PanId = sch.PanId AND p.IsActive = 1
     INNER JOIN dbo.AuditTemplates t ON t.TemplateId = sch.TemplateId AND t.IsActive = 1
     WHERE sch.IsActive = 1
       AND NOT EXISTS (
         SELECT 1 FROM dbo.AuditAssignments aa
         WHERE aa.TemplateId = sch.TemplateId AND aa.PanId = sch.PanId AND aa.WeekKey = @WeekKey
       )`,
    [
      { name: 'WeekKey', type: sql.NVarChar(15), value: weekKey },
      { name: 'DueDate', type: sql.Date, value: dueDate },
    ]
  );

  return { weekKey, createdCount: res.recordset.length };
}

// ============================================================================
// TEMPLATES & QUESTIONS
// ============================================================================
async function listTemplates(req, res, next) {
  try {
    const tRes = await executeQuery(`
      SELECT t.*, u.FullName AS CreatedByName
      FROM dbo.AuditTemplates t
      INNER JOIN dbo.Users u ON u.UserId = t.CreatedBy
      WHERE t.IsActive = 1
      ORDER BY t.AreaType, t.TemplateCode
    `);
    const qRes = await executeQuery(`
      SELECT * FROM dbo.AuditQuestions WHERE IsActive = 1 ORDER BY TemplateId, SortOrder, QuestionId
    `);
    const qMap = {};
    for (const q of qRes.recordset) {
      if (!qMap[q.TemplateId]) qMap[q.TemplateId] = [];
      qMap[q.TemplateId].push(q);
    }
    const data = tRes.recordset.map((t) => ({ ...t, questions: qMap[t.TemplateId] || [] }));
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

async function createTemplate(req, res, next) {
  try {
    const { templateCode, templateName, areaType, frequency = 'WEEKLY', description = null, questions = [] } = req.body;
    const created = await withTransaction(async (tx, s) => {
      const ins = await new s.Request(tx)
        .input('Code', s.NVarChar(30), templateCode)
        .input('Name', s.NVarChar(150), templateName)
        .input('AreaType', s.NVarChar(30), areaType)
        .input('Freq', s.NVarChar(20), frequency)
        .input('Desc', s.NVarChar(400), description)
        .input('UserId', s.Int, req.user.userId)
        .query(`
          INSERT INTO dbo.AuditTemplates (TemplateCode, TemplateName, AreaType, Frequency, Description, CreatedBy)
          OUTPUT INSERTED.*
          VALUES (@Code, @Name, @AreaType, @Freq, @Desc, @UserId)
        `);
      const tpl = ins.recordset[0];

      for (let i = 0; i < questions.length; i += 1) {
        const q = questions[i];
        await new s.Request(tx)
          .input('TemplateId', s.Int, tpl.TemplateId)
          .input('SortOrder', s.Int, q.sortOrder || i + 1)
          .input('QuestionText', s.NVarChar(400), q.questionText)
          .input('QuestionType', s.NVarChar(20), q.questionType || 'CHECKLIST')
          .input('ExpectedUnit', s.NVarChar(20), q.expectedUnit || null)
          .input('MinThreshold', s.Decimal(10, 2), q.minThreshold ?? null)
          .input('MaxThreshold', s.Decimal(10, 2), q.maxThreshold ?? null)
          .input('FailureSeverity', s.NVarChar(20), q.failureSeverity || 'MEDIUM')
          .query(`
            INSERT INTO dbo.AuditQuestions (TemplateId, SortOrder, QuestionText, QuestionType, ExpectedUnit, MinThreshold, MaxThreshold, FailureSeverity)
            VALUES (@TemplateId, @SortOrder, @QuestionText, @QuestionType, @ExpectedUnit, @MinThreshold, @MaxThreshold, @FailureSeverity)
          `);
      }

      await logAudit({ transaction: tx, userId: req.user.userId, username: req.user.username, action: 'CREATE', module: 'AuditTemplates', recordId: tpl.TemplateId, newValue: tpl, ipAddress: req.clientIp });
      return tpl;
    });
    res.status(201).json({ success: true, data: created });
  } catch (err) {
    next(err);
  }
}

async function addQuestionToTemplate(req, res, next) {
  try {
    const templateId = parseInt(req.params.id, 10);
    const q = req.body;
    const ins = await executeQuery(
      `INSERT INTO dbo.AuditQuestions (TemplateId, SortOrder, QuestionText, QuestionType, ExpectedUnit, MinThreshold, MaxThreshold, FailureSeverity)
       OUTPUT INSERTED.*
       VALUES (@TemplateId, @SortOrder, @QuestionText, @QuestionType, @ExpectedUnit, @MinThreshold, @MaxThreshold, @FailureSeverity)`,
      [
        { name: 'TemplateId', type: sql.Int, value: templateId },
        { name: 'SortOrder', type: sql.Int, value: q.sortOrder || 1 },
        { name: 'QuestionText', type: sql.NVarChar(400), value: q.questionText },
        { name: 'QuestionType', type: sql.NVarChar(20), value: q.questionType || 'CHECKLIST' },
        { name: 'ExpectedUnit', type: sql.NVarChar(20), value: q.expectedUnit || null },
        { name: 'MinThreshold', type: sql.Decimal(10, 2), value: q.minThreshold ?? null },
        { name: 'MaxThreshold', type: sql.Decimal(10, 2), value: q.maxThreshold ?? null },
        { name: 'FailureSeverity', type: sql.NVarChar(20), value: q.failureSeverity || 'MEDIUM' },
      ]
    );
    res.status(201).json({ success: true, data: ins.recordset[0] });
  } catch (err) {
    next(err);
  }
}

// ============================================================================
// WEEKLY SCHEDULES & ASSIGNMENTS
// ============================================================================
async function listAssignments(req, res, next) {
  try {
    const siteId = req.query.siteId ? parseInt(req.query.siteId, 10) : null;
    const areaId = req.query.areaId ? parseInt(req.query.areaId, 10) : null;
    const panId = req.query.panId ? parseInt(req.query.panId, 10) : null;
    const status = req.query.status || null;
    const weekKey = req.query.weekKey || null;
    const supId = req.user.role === 'SUPERVISOR' ? req.user.userId : (req.query.supervisorId ? parseInt(req.query.supervisorId, 10) : null);

    const r = await executeQuery(
      `SELECT aa.*, t.TemplateCode, t.TemplateName, t.AreaType,
              st.SiteCode, st.SiteName, a.AreaName, sec.SectionName,
              p.PanCode, p.PanName, p.PanCategory, u.FullName AS SupervisorName,
              (SELECT TOP 1 ar.AuditRecordId FROM dbo.AuditRecords ar WHERE ar.AssignmentId = aa.AssignmentId ORDER BY ar.SubmissionSeq DESC) AS LatestAuditRecordId,
              (SELECT TOP 1 ar.OverallScorePct FROM dbo.AuditRecords ar WHERE ar.AssignmentId = aa.AssignmentId ORDER BY ar.SubmissionSeq DESC) AS LatestScorePct,
              (SELECT TOP 1 ar.FailedCount FROM dbo.AuditRecords ar WHERE ar.AssignmentId = aa.AssignmentId ORDER BY ar.SubmissionSeq DESC) AS LatestFailedCount
       FROM dbo.AuditAssignments aa
       INNER JOIN dbo.AuditTemplates t ON t.TemplateId = aa.TemplateId
       INNER JOIN dbo.Sites st ON st.SiteId = aa.SiteId
       INNER JOIN dbo.Areas a ON a.AreaId = aa.AreaId
       LEFT JOIN dbo.Sections sec ON sec.SectionId = aa.SectionId
       INNER JOIN dbo.Pans p ON p.PanId = aa.PanId
       LEFT JOIN dbo.Users u ON u.UserId = aa.AssignedSupervisorId
       WHERE (@SiteId IS NULL OR aa.SiteId = @SiteId)
         AND (@AreaId IS NULL OR aa.AreaId = @AreaId)
         AND (@PanId IS NULL OR aa.PanId = @PanId)
         AND (@Status IS NULL OR aa.Status = @Status)
         AND (@WeekKey IS NULL OR aa.WeekKey = @WeekKey)
         AND (@SupId IS NULL OR aa.AssignedSupervisorId = @SupId OR aa.AssignedSupervisorId IS NULL)
       ORDER BY aa.DueDate DESC, st.SiteCode, p.PanCode`,
      [
        { name: 'SiteId', type: sql.Int, value: siteId },
        { name: 'AreaId', type: sql.Int, value: areaId },
        { name: 'PanId', type: sql.Int, value: panId },
        { name: 'Status', type: sql.NVarChar(25), value: status },
        { name: 'WeekKey', type: sql.NVarChar(15), value: weekKey },
        { name: 'SupId', type: sql.Int, value: supId },
      ]
    );
    res.json({ success: true, data: r.recordset, currentWeekKey: getIsoWeekKey() });
  } catch (err) {
    next(err);
  }
}

async function generateWeekly(req, res, next) {
  try {
    const weekKey = req.body?.weekKey || getIsoWeekKey();
    const out = await generateWeeklyAssignmentsInternal(weekKey);
    res.json({ success: true, data: out });
  } catch (err) {
    next(err);
  }
}

async function getAssignmentForm(req, res, next) {
  try {
    const id = parseInt(req.params.id, 10);
    const aRes = await executeQuery(
      `SELECT aa.*, t.TemplateCode, t.TemplateName, t.AreaType, st.SiteCode, st.SiteName, a.AreaName, p.PanCode, p.PanName, p.PanCategory
       FROM dbo.AuditAssignments aa
       INNER JOIN dbo.AuditTemplates t ON t.TemplateId = aa.TemplateId
       INNER JOIN dbo.Sites st ON st.SiteId = aa.SiteId
       INNER JOIN dbo.Areas a ON a.AreaId = aa.AreaId
       INNER JOIN dbo.Pans p ON p.PanId = aa.PanId
       WHERE aa.AssignmentId = @Id`,
      [{ name: 'Id', type: sql.Int, value: id }]
    );
    const assignment = aRes.recordset[0];
    if (!assignment) throw new ApiError(404, 'Audit assignment not found');

    const qRes = await executeQuery(
      `SELECT * FROM dbo.AuditQuestions WHERE TemplateId = @TplId AND IsActive = 1 ORDER BY SortOrder, QuestionId`,
      [{ name: 'TplId', type: sql.Int, value: assignment.TemplateId }]
    );

    const recRes = await executeQuery(
      `SELECT ar.*, u.FullName AS SubmittedByName, rv.FullName AS ReviewedByName
       FROM dbo.AuditRecords ar
       INNER JOIN dbo.Users u ON u.UserId = ar.SubmittedBy
       LEFT JOIN dbo.Users rv ON rv.UserId = ar.ReviewedBy
       WHERE ar.AssignmentId = @Id
       ORDER BY ar.SubmissionSeq DESC`,
      [{ name: 'Id', type: sql.Int, value: id }]
    );

    let latestResponses = [];
    let latestPhotos = [];
    if (recRes.recordset[0]) {
      const respRes = await executeQuery(
        `SELECT r.*, q.QuestionText, q.FailureSeverity
         FROM dbo.AuditResponses r
         INNER JOIN dbo.AuditQuestions q ON q.QuestionId = r.QuestionId
         WHERE r.AuditRecordId = @RecId`,
        [{ name: 'RecId', type: sql.Int, value: recRes.recordset[0].AuditRecordId }]
      );
      latestResponses = respRes.recordset;

      const phRes = await executeQuery(
        `SELECT * FROM dbo.AuditPhotos WHERE EntityType = 'AUDIT_RECORD' AND EntityId = @RecId`,
        [{ name: 'RecId', type: sql.BigInt, value: recRes.recordset[0].AuditRecordId }]
      );
      latestPhotos = phRes.recordset;
    }

    res.json({
      success: true,
      data: {
        assignment,
        questions: qRes.recordset,
        submissions: recRes.recordset,
        latestResponses,
        latestPhotos,
      },
    });
  } catch (err) {
    next(err);
  }
}

async function submitAudit(req, res, next) {
  try {
    const assignmentId = parseInt(req.params.id, 10);
    const { responses = [], remarks = null, photoUrls = [], saveOnly = false } = req.body;

    const result = await withTransaction(async (tx, s) => {
      const aRes = await new s.Request(tx)
        .input('Id', s.Int, assignmentId)
        .query(`
          SELECT aa.*, p.PanCode, p.PanName, st.SiteCode
          FROM dbo.AuditAssignments aa WITH (UPDLOCK, HOLDLOCK)
          INNER JOIN dbo.Pans p ON p.PanId = aa.PanId
          INNER JOIN dbo.Sites st ON st.SiteId = aa.SiteId
          WHERE aa.AssignmentId = @Id
        `);
      const assignment = aRes.recordset[0];
      if (!assignment) throw new ApiError(404, 'Audit assignment not found');
      if (['SUBMITTED', 'REVIEWED'].includes(assignment.Status)) {
        throw new ApiError(409, 'This weekly audit has already been submitted. Request authorized reopening to submit again.');
      }

      const qRes = await new s.Request(tx)
        .input('TplId', s.Int, assignment.TemplateId)
        .query(`SELECT * FROM dbo.AuditQuestions WHERE TemplateId = @TplId AND IsActive = 1`);
      const questionMap = new Map(qRes.recordset.map((q) => [q.QuestionId, q]));

      const seqRes = await new s.Request(tx)
        .input('AssignmentId', s.Int, assignmentId)
        .query(`SELECT ISNULL(MAX(SubmissionSeq), 0) + 1 AS NextSeq FROM dbo.AuditRecords WHERE AssignmentId = @AssignmentId`);
      const seq = seqRes.recordset[0].NextSeq;

      let passed = 0;
      let failed = 0;
      let na = 0;
      const failedItems = [];

      for (const r of responses) {
        const q = questionMap.get(Number(r.questionId));
        if (!q) continue;
        const ans = String(r.answer || 'PASS').toUpperCase();
        if (ans === 'PASS') passed += 1;
        else if (ans === 'FAIL') {
          failed += 1;
          failedItems.push({ question: q, response: r });
        } else {
          na += 1;
        }
      }

      const applicable = passed + failed;
      const scorePct = applicable > 0 ? round((passed / applicable) * 100, 2) : 100;
      const recStatus = saveOnly ? 'IN_PROGRESS' : 'SUBMITTED';

      const recIns = await new s.Request(tx)
        .input('AssignmentId', s.Int, assignmentId)
        .input('TemplateId', s.Int, assignment.TemplateId)
        .input('SiteId', s.Int, assignment.SiteId)
        .input('AreaId', s.Int, assignment.AreaId)
        .input('SectionId', s.Int, assignment.SectionId)
        .input('PanId', s.Int, assignment.PanId)
        .input('Seq', s.Int, seq)
        .input('SubmittedBy', s.Int, req.user.userId)
        .input('SubmittedAt', s.DateTime2(3), saveOnly ? null : new Date())
        .input('TotalQ', s.Int, responses.length)
        .input('Passed', s.Int, passed)
        .input('Failed', s.Int, failed)
        .input('Na', s.Int, na)
        .input('Score', s.Decimal(6, 2), scorePct)
        .input('Remarks', s.NVarChar(500), remarks)
        .input('Status', s.NVarChar(25), recStatus)
        .query(`
          INSERT INTO dbo.AuditRecords
            (AssignmentId, TemplateId, SiteId, AreaId, SectionId, PanId, SubmissionSeq, SubmittedBy, SubmittedAt,
             TotalQuestions, PassedCount, FailedCount, NaCount, OverallScorePct, Remarks, Status)
          OUTPUT INSERTED.*
          VALUES
            (@AssignmentId, @TemplateId, @SiteId, @AreaId, @SectionId, @PanId, @Seq, @SubmittedBy, @SubmittedAt,
             @TotalQ, @Passed, @Failed, @Na, @Score, @Remarks, @Status)
        `);
      const auditRecord = recIns.recordset[0];

      for (const r of responses) {
        await new s.Request(tx)
          .input('AuditRecordId', s.Int, auditRecord.AuditRecordId)
          .input('QuestionId', s.Int, Number(r.questionId))
          .input('Answer', s.NVarChar(10), String(r.answer || 'PASS').toUpperCase())
          .input('NumericValue', s.Decimal(12, 2), r.numericValue !== undefined && r.numericValue !== '' && r.numericValue !== null ? Number(r.numericValue) : null)
          .input('Remarks', s.NVarChar(400), r.remarks || null)
          .query(`
            INSERT INTO dbo.AuditResponses (AuditRecordId, QuestionId, Answer, NumericValue, Remarks)
            VALUES (@AuditRecordId, @QuestionId, @Answer, @NumericValue, @Remarks)
          `);
      }

      for (const url of photoUrls) {
        await new s.Request(tx)
          .input('EntityType', s.NVarChar(30), 'AUDIT_RECORD')
          .input('EntityId', s.BigInt, auditRecord.AuditRecordId)
          .input('FileName', s.NVarChar(255), url.split('/').pop() || 'photo.jpg')
          .input('FilePath', s.NVarChar(400), url)
          .input('MimeType', s.NVarChar(80), 'image/jpeg')
          .input('Size', s.BigInt, 0)
          .input('UploadedBy', s.Int, req.user.userId)
          .query(`
            INSERT INTO dbo.AuditPhotos (EntityType, EntityId, FileName, FilePath, MimeType, FileSizeBytes, UploadedBy)
            VALUES (@EntityType, @EntityId, @FileName, @FilePath, @MimeType, @Size, @UploadedBy)
          `);
      }

      await new s.Request(tx)
        .input('Id', s.Int, assignmentId)
        .input('Status', s.NVarChar(25), recStatus)
        .query(`UPDATE dbo.AuditAssignments SET Status = @Status, UpdatedAt = SYSUTCDATETIME() WHERE AssignmentId = @Id`);

      await new s.Request(tx)
        .input('AuditRecordId', s.Int, auditRecord.AuditRecordId)
        .input('AssignmentId', s.Int, assignmentId)
        .input('Action', s.NVarChar(30), recStatus)
        .input('ActionBy', s.Int, req.user.userId)
        .input('Comments', s.NVarChar(500), remarks || `Audit ${recStatus}`)
        .query(`INSERT INTO dbo.AuditApprovals (AuditRecordId, AssignmentId, Action, ActionBy, Comments) VALUES (@AuditRecordId, @AssignmentId, @Action, @ActionBy, @Comments)`);

      // Automatically create Issues from every failed audit response
      const createdIssues = [];
      if (!saveOnly && failedItems.length > 0) {
        const seqIss = await new s.Request(tx).query(`SELECT ISNULL(MAX(IssueId), 0) AS MaxId FROM dbo.Issues`);
        let nextIssueNum = seqIss.recordset[0].MaxId + 1;

        for (const item of failedItems) {
          const issueCode = `ISS-${new Date().getFullYear()}-${String(nextIssueNum++).padStart(4, '0')}`;
          const sev = item.question.FailureSeverity || 'MEDIUM';
          const title = `[Audit Fail - ${assignment.PanCode}] ${item.question.QuestionText.slice(0, 140)}`;
          const desc = `Auto-generated from Weekly Audit (${assignment.WeekKey}) on ${assignment.PanCode} (${assignment.PanName}). Remarks: ${item.response.remarks || 'Failed inspection criterion'}.`;

          const issIns = await new s.Request(tx)
            .input('IssueCode', s.NVarChar(30), issueCode)
            .input('Title', s.NVarChar(200), title)
            .input('Description', s.NVarChar(800), desc)
            .input('Category', s.NVarChar(50), 'AUDIT_DEFICIENCY')
            .input('Severity', s.NVarChar(20), sev)
            .input('SiteId', s.Int, assignment.SiteId)
            .input('AreaId', s.Int, assignment.AreaId)
            .input('SectionId', s.Int, assignment.SectionId)
            .input('PanId', s.Int, assignment.PanId)
            .input('SourceType', s.NVarChar(30), 'AUDIT_FAIL')
            .input('SourceRecordId', s.BigInt, auditRecord.AuditRecordId)
            .input('ReportedBy', s.Int, req.user.userId)
            .input('BeforePhotoUrl', s.NVarChar(300), photoUrls[0] || null)
            .query(`
              INSERT INTO dbo.Issues
                (IssueCode, Title, Description, Category, Severity, SiteId, AreaId, SectionId, PanId, SourceType, SourceRecordId, Status, ReportedBy, BeforePhotoUrl)
              OUTPUT INSERTED.*
              VALUES
                (@IssueCode, @Title, @Description, @Category, @Severity, @SiteId, @AreaId, @SectionId, @PanId, @SourceType, @SourceRecordId, 'OPEN', @ReportedBy, @BeforePhotoUrl)
            `);
          const newIssue = issIns.recordset[0];
          createdIssues.push(newIssue);

          await new s.Request(tx)
            .input('IssueId', s.Int, newIssue.IssueId)
            .input('ActionBy', s.Int, req.user.userId)
            .input('Comments', s.NVarChar(500), 'Auto-opened from failed audit question')
            .query(`INSERT INTO dbo.IssueHistory (IssueId, FromStatus, ToStatus, ActionBy, Comments) VALUES (@IssueId, NULL, 'OPEN', @ActionBy, @Comments)`);

          if (['HIGH', 'CRITICAL'].includes(sev)) {
            await triggerAlert({
              transaction: tx,
              alertKey: `AUDIT_ISSUE_${newIssue.IssueId}`,
              alertType: sev === 'CRITICAL' ? 'CRITICAL_SAFETY' : 'MAINTENANCE_REQUIRED',
              severity: sev,
              siteId: assignment.SiteId,
              areaId: assignment.AreaId,
              panId: assignment.PanId,
              title: `${sev} Audit Issue Raised (${assignment.PanCode})`,
              message: `${issueCode}: ${item.question.QuestionText}`,
              sourceModule: 'Issues',
              sourceRecordId: newIssue.IssueId,
            });
          }
        }
      }

      await logAudit({ transaction: tx, userId: req.user.userId, username: req.user.username, action: recStatus, module: 'AuditRecords', recordId: auditRecord.AuditRecordId, newValue: { scorePct, failed, issuesCreated: createdIssues.length }, ipAddress: req.clientIp });
      return { auditRecord, createdIssues };
    });

    res.status(201).json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
}

async function reopenAssignment(req, res, next) {
  try {
    const id = parseInt(req.params.id, 10);
    const reason = (req.body?.reason || '').trim();
    if (reason.length < 5) throw new ApiError(400, 'Reopening reason is required (min 5 characters)');

    await withTransaction(async (tx, s) => {
      const aRes = await new s.Request(tx).input('Id', s.Int, id).query(`SELECT * FROM dbo.AuditAssignments WHERE AssignmentId = @Id`);
      if (!aRes.recordset[0]) throw new ApiError(404, 'Assignment not found');

      await new s.Request(tx)
        .input('Id', s.Int, id)
        .input('Reason', s.NVarChar(400), reason)
        .input('UserId', s.Int, req.user.userId)
        .query(`
          UPDATE dbo.AuditAssignments
          SET Status = 'PENDING', ReopenedCount = ReopenedCount + 1, ReopenReason = @Reason,
              ReopenedBy = @UserId, ReopenedAt = SYSUTCDATETIME(), UpdatedAt = SYSUTCDATETIME()
          WHERE AssignmentId = @Id
        `);

      await logAudit({ transaction: tx, userId: req.user.userId, username: req.user.username, action: 'REOPEN_AUDIT', module: 'AuditAssignments', recordId: id, changeReason: reason, ipAddress: req.clientIp });
    });

    res.json({ success: true, message: 'Weekly audit assignment reopened with reason logged' });
  } catch (err) {
    next(err);
  }
}

async function reviewAuditRecord(req, res, next) {
  try {
    const recordId = parseInt(req.params.id, 10);
    const comments = (req.body?.comments || 'Reviewed by Manager').trim();

    await withTransaction(async (tx, s) => {
      const rRes = await new s.Request(tx).input('Id', s.Int, recordId).query(`SELECT * FROM dbo.AuditRecords WHERE AuditRecordId = @Id`);
      const rec = rRes.recordset[0];
      if (!rec) throw new ApiError(404, 'Audit record not found');

      await new s.Request(tx)
        .input('Id', s.Int, recordId)
        .input('UserId', s.Int, req.user.userId)
        .query(`UPDATE dbo.AuditRecords SET Status = 'REVIEWED', ReviewedBy = @UserId, ReviewedAt = SYSUTCDATETIME(), UpdatedAt = SYSUTCDATETIME() WHERE AuditRecordId = @Id`);

      await new s.Request(tx)
        .input('AssignmentId', s.Int, rec.AssignmentId)
        .query(`UPDATE dbo.AuditAssignments SET Status = 'REVIEWED', UpdatedAt = SYSUTCDATETIME() WHERE AssignmentId = @AssignmentId`);

      await new s.Request(tx)
        .input('AuditRecordId', s.Int, recordId)
        .input('AssignmentId', s.Int, rec.AssignmentId)
        .input('ActionBy', s.Int, req.user.userId)
        .input('Comments', s.NVarChar(500), comments)
        .query(`INSERT INTO dbo.AuditApprovals (AuditRecordId, AssignmentId, Action, ActionBy, Comments) VALUES (@AuditRecordId, @AssignmentId, 'REVIEWED', @ActionBy, @Comments)`);
    });

    res.json({ success: true, message: 'Audit record marked REVIEWED' });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  getIsoWeekKey,
  generateWeeklyAssignmentsInternal,
  listTemplates,
  createTemplate,
  addQuestionToTemplate,
  listAssignments,
  generateWeekly,
  getAssignmentForm,
  submitAudit,
  reopenAssignment,
  reviewAuditRecord,
};
