const { executeQuery, withTransaction, sql } = require('../config/db');
const ApiError = require('../utils/apiError');
const { logAudit } = require('../utils/auditLogger');
const { triggerAlert, getOperationalRules } = require('../services/alertService');
const { round } = require('../utils/calculations');

async function listRakingEntries(req, res, next) {
  try {
    const panId = req.query.panId ? parseInt(req.query.panId, 10) : null;
    const siteId = req.query.siteId ? parseInt(req.query.siteId, 10) : null;
    const direction = req.query.direction || null;
    const startDate = req.query.startDate || null;
    const endDate = req.query.endDate || null;

    const rules = await getOperationalRules();
    const r = await executeQuery(
      `SELECT rk.*, p.PanCode, p.PanName, st.SiteCode, st.SiteName, a.AreaName, u.FullName AS RecordedByName
       FROM dbo.PanRakingEntries rk
       INNER JOIN dbo.Pans p ON p.PanId = rk.PanId
       INNER JOIN dbo.Sites st ON st.SiteId = rk.SiteId
       INNER JOIN dbo.Areas a ON a.AreaId = rk.AreaId
       INNER JOIN dbo.Users u ON u.UserId = rk.RecordedBy
       WHERE (@PanId IS NULL OR rk.PanId = @PanId)
         AND (@SiteId IS NULL OR rk.SiteId = @SiteId)
         AND (@Direction IS NULL OR rk.Direction = @Direction)
         AND (@StartDate IS NULL OR rk.RakingDate >= @StartDate)
         AND (@EndDate IS NULL OR rk.RakingDate <= @EndDate)
       ORDER BY rk.RakingDate DESC, rk.RakingId DESC`,
      [
        { name: 'PanId', type: sql.Int, value: panId },
        { name: 'SiteId', type: sql.Int, value: siteId },
        { name: 'Direction', type: sql.NVarChar(15), value: direction },
        { name: 'StartDate', type: sql.Date, value: startDate },
        { name: 'EndDate', type: sql.Date, value: endDate },
      ]
    );
    res.json({ success: true, data: { rules, rows: r.recordset } });
  } catch (err) {
    next(err);
  }
}

async function createRakingRecord(tx, b, user, clientIp, unifiedId = null) {
  const rules = await getOperationalRules(tx);
  const direction = String(b.direction || 'VERTICAL').toUpperCase();
  if (!['VERTICAL', 'HORIZONTAL'].includes(direction)) {
    throw new ApiError(400, 'Direction must be VERTICAL or HORIZONTAL');
  }
  if (rules.rakingDirection !== 'BOTH' && rules.rakingDirection !== direction) {
    throw new ApiError(400, `Configured operating direction is ${rules.rakingDirection}; ${direction} raking is not active`);
  }

  const panRes = await new sql.Request(tx)
    .input('PanId', sql.Int, b.panId)
    .query(`SELECT PanId, PanCode, PanName, SiteId, AreaId, VerticalLines, HorizontalLines FROM dbo.Pans WHERE PanId = @PanId AND IsActive = 1`);
  const pan = panRes.recordset[0];
  if (!pan) throw new ApiError(404, 'Pan not found');

  const totalLines = parseInt(b.totalLines || (direction === 'VERTICAL' ? pan.VerticalLines : pan.HorizontalLines) || 1, 10);
  const completedLines = parseInt(b.completedLines || 0, 10);
  const completionPct = Math.min(100, round((completedLines / Math.max(1, totalLines)) * 100, 2));

  const formatTime = (t) => (!t ? null : (t.length === 5 ? `${t}:00` : t));

  const ins = await new sql.Request(tx)
    .input('RakingDate', sql.Date, b.rakingDate)
    .input('SiteId', sql.Int, pan.SiteId)
    .input('AreaId', sql.Int, pan.AreaId)
    .input('PanId', sql.Int, pan.PanId)
    .input('Direction', sql.NVarChar(15), direction)
    .input('PassesCount', sql.Int, parseInt(b.passesCount || 1, 10))
    .input('CompletedLines', sql.Int, completedLines)
    .input('TotalLines', sql.Int, totalLines)
    .input('CompletionPct', sql.Decimal(5, 2), completionPct)
    .input('WorkerCount', sql.Int, parseInt(b.workerCount || 1, 10))
    .input('StartTime', sql.VarChar(10), formatTime(b.startTime))
    .input('EndTime', sql.VarChar(10), formatTime(b.endTime))
    .input('ConditionStatus', sql.NVarChar(50), b.conditionStatus || 'GOOD')
    .input('Remarks', sql.NVarChar(400), b.remarks || null)
    .input('RecordedBy', sql.Int, user.userId)
    .input('UnifiedId', sql.NVarChar(60), unifiedId)
    .query(`
      INSERT INTO dbo.PanRakingEntries
        (RakingDate, SiteId, AreaId, PanId, Direction, PassesCount, CompletedLines, TotalLines, CompletionPct,
         WorkerCount, StartTime, EndTime, ConditionStatus, Remarks, RecordedBy, UnifiedSubmissionId)
      OUTPUT INSERTED.*
      VALUES
        (@RakingDate, @SiteId, @AreaId, @PanId, @Direction, @PassesCount, @CompletedLines, @TotalLines, @CompletionPct,
         @WorkerCount, CAST(@StartTime AS TIME(0)), CAST(@EndTime AS TIME(0)), @ConditionStatus, @Remarks, @RecordedBy, @UnifiedId)
    `);
  const raking = ins.recordset[0];

  if (Array.isArray(b.lineDetails)) {
    for (const ld of b.lineDetails) {
      await new sql.Request(tx)
        .input('RakingId', sql.BigInt, raking.RakingId)
        .input('GridLineId', sql.Int, ld.gridLineId || null)
        .input('LineCode', sql.NVarChar(40), ld.lineCode)
        .input('IsCompleted', sql.Bit, ld.isCompleted ? 1 : 0)
        .input('Passes', sql.Int, ld.passes || 1)
        .input('Notes', sql.NVarChar(200), ld.conditionNotes || null)
        .query(`
          INSERT INTO dbo.PanRakingLineDetails (RakingId, GridLineId, LineCode, IsCompleted, Passes, ConditionNotes)
          VALUES (@RakingId, @GridLineId, @LineCode, @IsCompleted, @Passes, @Notes)
        `);
    }
  }

  if (completionPct < rules.rakingTargetPct) {
    await triggerAlert({
      transaction: tx,
      alertKey: `INCOMPLETE_RAKING_${pan.PanId}_${direction}_${b.rakingDate}`,
      alertType: 'INCOMPLETE_RAKING',
      severity: 'MEDIUM',
      siteId: pan.SiteId,
      areaId: pan.AreaId,
      panId: pan.PanId,
      title: `Incomplete ${direction} Raking (${pan.PanCode})`,
      message: `${pan.PanCode} completed ${completionPct}% (${completedLines}/${totalLines} lines) vs target ${rules.rakingTargetPct}%.`,
      sourceModule: 'PanRakingEntries',
      sourceRecordId: raking.RakingId,
    });
  }

  await logAudit({ transaction: tx, userId: user.userId, username: user.username, action: 'CREATE', module: 'PanRakingEntries', recordId: raking.RakingId, newValue: raking, ipAddress: clientIp });
  return raking;
}

async function createRakingEntry(req, res, next) {
  try {
    const created = await withTransaction((tx) => createRakingRecord(tx, req.body, req.user, req.clientIp));
    res.status(201).json({ success: true, data: created });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  listRakingEntries,
  createRakingEntry,
  createRakingRecord,
};
