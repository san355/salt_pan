const { executeQuery, withTransaction, sql } = require('../config/db');
const ApiError = require('../utils/apiError');
const { logAudit } = require('../utils/auditLogger');
const { getOperationalRules } = require('../services/alertService');

function diffDays(fromDate, toDate = new Date()) {
  if (!fromDate) return null;
  const d1 = new Date(fromDate);
  const d2 = new Date(toDate);
  if (Number.isNaN(d1.getTime()) || Number.isNaN(d2.getTime())) return null;
  return Math.max(0, Math.floor((d2.setHours(0, 0, 0, 0) - d1.setHours(0, 0, 0, 0)) / 86400000));
}

function enrichCycle(c) {
  const today = new Date();
  const daysSinceFilling = diffDays(c.FirstFillingDate, today);
  const daysSinceCrystallization = diffDays(c.CrystallizationStartDate, today);
  const actualCrystallizationDuration = c.CrystallizationStartDate && c.HarvestStartDate
    ? diffDays(c.CrystallizationStartDate, c.HarvestStartDate)
    : null;
  const harvestingInterval = c.HarvestStartDate && c.HarvestCompletionDate
    ? diffDays(c.HarvestStartDate, c.HarvestCompletionDate)
    : null;
  const totalProductionDays = c.PreparationDate
    ? diffDays(c.PreparationDate, c.HarvestCompletionDate || today)
    : null;

  return {
    ...c,
    daysSinceFilling,
    daysSinceCrystallization,
    actualCrystallizationDuration,
    harvestingInterval,
    totalProductionDays,
    isOverdueReview: !c.SupervisorConfirmedHarvest && daysSinceFilling !== null && daysSinceFilling > Number(c.TargetCycleDaysMax || 14),
  };
}

async function listCycles(req, res, next) {
  try {
    const panId = req.query.panId ? parseInt(req.query.panId, 10) : null;
    const siteId = req.query.siteId ? parseInt(req.query.siteId, 10) : null;
    const r = await executeQuery(
      `SELECT c.*, p.PanCode, p.PanName, p.PanCategory, st.SiteCode, st.SiteName, a.AreaName,
              cu.FullName AS ConfirmedByName,
              (SELECT ISNULL(SUM(h.QuantityMT), 0) FROM dbo.PanHarvestRecords h WHERE h.CycleId = c.CycleId) AS TotalHarvestedMT
       FROM dbo.PanProductionCycles c
       INNER JOIN dbo.Pans p ON p.PanId = c.PanId
       INNER JOIN dbo.Sites st ON st.SiteId = p.SiteId
       INNER JOIN dbo.Areas a ON a.AreaId = p.AreaId
       LEFT JOIN dbo.Users cu ON cu.UserId = c.ConfirmedBy
       WHERE (@PanId IS NULL OR c.PanId = @PanId)
         AND (@SiteId IS NULL OR p.SiteId = @SiteId)
       ORDER BY c.CycleId DESC`,
      [
        { name: 'PanId', type: sql.Int, value: panId },
        { name: 'SiteId', type: sql.Int, value: siteId },
      ]
    );
    res.json({ success: true, data: r.recordset.map(enrichCycle) });
  } catch (err) {
    next(err);
  }
}

async function createCycle(req, res, next) {
  try {
    const b = req.body;
    const rules = await getOperationalRules();

    const created = await withTransaction(async (tx, s) => {
      const seqRes = await new s.Request(tx)
        .input('PanId', s.Int, b.panId)
        .query(`SELECT ISNULL(MAX(CycleNumber), 0) + 1 AS NextNum FROM dbo.PanProductionCycles WHERE PanId = @PanId`);
      const cycleNum = seqRes.recordset[0].NextNum;

      const minDays = parseInt(b.targetCycleDaysMin || rules.harvestCycleMinDays, 10);
      const maxDays = parseInt(b.targetCycleDaysMax || rules.harvestCycleMaxDays, 10);

      let expectedHarvest = b.expectedHarvestDate || null;
      if (!expectedHarvest && b.firstFillingDate) {
        const d = new Date(b.firstFillingDate);
        d.setDate(d.getDate() + maxDays);
        expectedHarvest = d.toISOString().slice(0, 10);
      }

      const ins = await new s.Request(tx)
        .input('PanId', s.Int, b.panId)
        .input('CycleNumber', s.Int, cycleNum)
        .input('PreparationDate', s.Date, b.preparationDate || null)
        .input('CleaningDate', s.Date, b.cleaningDate || null)
        .input('FirstFillingDate', s.Date, b.firstFillingDate || null)
        .input('CrystallizationStartDate', s.Date, b.crystallizationStartDate || null)
        .input('FirstCrystalDate', s.Date, b.firstCrystalDate || null)
        .input('ExpectedHarvestDate', s.Date, expectedHarvest)
        .input('HarvestStartDate', s.Date, b.harvestStartDate || null)
        .input('HarvestCompletionDate', s.Date, b.harvestCompletionDate || null)
        .input('NextCleaningDate', s.Date, b.nextCleaningDate || null)
        .input('NextFillingDate', s.Date, b.nextFillingDate || null)
        .input('MinDays', s.Int, minDays)
        .input('MaxDays', s.Int, maxDays)
        .input('CycleStatus', s.NVarChar(30), b.cycleStatus || 'PREPARATION')
        .input('Remarks', s.NVarChar(500), b.remarks || null)
        .input('CreatedBy', s.Int, req.user.userId)
        .query(`
          INSERT INTO dbo.PanProductionCycles
            (PanId, CycleNumber, PreparationDate, CleaningDate, FirstFillingDate, CrystallizationStartDate, FirstCrystalDate,
             ExpectedHarvestDate, HarvestStartDate, HarvestCompletionDate, NextCleaningDate, NextFillingDate,
             TargetCycleDaysMin, TargetCycleDaysMax, CycleStatus, Remarks, CreatedBy)
          OUTPUT INSERTED.*
          VALUES
            (@PanId, @CycleNumber, @PreparationDate, @CleaningDate, @FirstFillingDate, @CrystallizationStartDate, @FirstCrystalDate,
             @ExpectedHarvestDate, @HarvestStartDate, @HarvestCompletionDate, @NextCleaningDate, @NextFillingDate,
             @MinDays, @MaxDays, @CycleStatus, @Remarks, @CreatedBy)
        `);

      await logAudit({ transaction: tx, userId: req.user.userId, username: req.user.username, action: 'CREATE', module: 'PanProductionCycles', recordId: ins.recordset[0].CycleId, newValue: ins.recordset[0], ipAddress: req.clientIp });
      return enrichCycle(ins.recordset[0]);
    });

    res.status(201).json({ success: true, data: created });
  } catch (err) {
    next(err);
  }
}

async function updateCycle(req, res, next) {
  try {
    const id = parseInt(req.params.id, 10);
    const b = req.body;
    const updated = await withTransaction(async (tx, s) => {
      const oldRes = await new s.Request(tx).input('Id', s.Int, id).query(`SELECT * FROM dbo.PanProductionCycles WHERE CycleId = @Id`);
      const prev = oldRes.recordset[0];
      if (!prev) throw new ApiError(404, 'Production cycle not found');

      // Never allow harvest completion without supervisor confirmation
      if (b.cycleStatus === 'COMPLETED' && !prev.SupervisorConfirmedHarvest && !b.supervisorConfirmedHarvest) {
        throw new ApiError(400, 'Harvest completion requires explicit Supervisor confirmation');
      }

      const upd = await new s.Request(tx)
        .input('Id', s.Int, id)
        .input('PreparationDate', s.Date, b.preparationDate ?? prev.PreparationDate)
        .input('CleaningDate', s.Date, b.cleaningDate ?? prev.CleaningDate)
        .input('FirstFillingDate', s.Date, b.firstFillingDate ?? prev.FirstFillingDate)
        .input('CrystallizationStartDate', s.Date, b.crystallizationStartDate ?? prev.CrystallizationStartDate)
        .input('FirstCrystalDate', s.Date, b.firstCrystalDate ?? prev.FirstCrystalDate)
        .input('ExpectedHarvestDate', s.Date, b.expectedHarvestDate ?? prev.ExpectedHarvestDate)
        .input('HarvestStartDate', s.Date, b.harvestStartDate ?? prev.HarvestStartDate)
        .input('HarvestCompletionDate', s.Date, b.harvestCompletionDate ?? prev.HarvestCompletionDate)
        .input('NextCleaningDate', s.Date, b.nextCleaningDate ?? prev.NextCleaningDate)
        .input('NextFillingDate', s.Date, b.nextFillingDate ?? prev.NextFillingDate)
        .input('CycleStatus', s.NVarChar(30), b.cycleStatus ?? prev.CycleStatus)
        .input('Remarks', s.NVarChar(500), b.remarks ?? prev.Remarks)
        .query(`
          UPDATE dbo.PanProductionCycles
          SET PreparationDate=@PreparationDate, CleaningDate=@CleaningDate, FirstFillingDate=@FirstFillingDate,
              CrystallizationStartDate=@CrystallizationStartDate, FirstCrystalDate=@FirstCrystalDate,
              ExpectedHarvestDate=@ExpectedHarvestDate, HarvestStartDate=@HarvestStartDate,
              HarvestCompletionDate=@HarvestCompletionDate, NextCleaningDate=@NextCleaningDate,
              NextFillingDate=@NextFillingDate, CycleStatus=@CycleStatus, Remarks=@Remarks, UpdatedAt=SYSUTCDATETIME()
          OUTPUT INSERTED.*
          WHERE CycleId = @Id
        `);
      await logAudit({ transaction: tx, userId: req.user.userId, username: req.user.username, action: 'UPDATE', module: 'PanProductionCycles', recordId: id, previousValue: prev, newValue: upd.recordset[0], ipAddress: req.clientIp });
      return enrichCycle(upd.recordset[0]);
    });
    res.json({ success: true, data: updated });
  } catch (err) {
    next(err);
  }
}

async function confirmHarvest(req, res, next) {
  try {
    const cycleId = parseInt(req.params.id, 10);
    const { harvestDate, quantityMT, qualityGrade, moisturePct, photoUrl, remarks } = req.body;

    const result = await withTransaction(async (tx, s) => {
      const cRes = await new s.Request(tx).input('Id', s.Int, cycleId).query(`SELECT * FROM dbo.PanProductionCycles WITH (UPDLOCK) WHERE CycleId = @Id`);
      const cycle = cRes.recordset[0];
      if (!cycle) throw new ApiError(404, 'Production cycle not found');

      const hDate = harvestDate || new Date().toISOString().slice(0, 10);
      const hIns = await new s.Request(tx)
        .input('CycleId', s.Int, cycleId)
        .input('PanId', s.Int, cycle.PanId)
        .input('HarvestDate', s.Date, hDate)
        .input('QuantityMT', s.Decimal(14, 3), Number(quantityMT || 0))
        .input('QualityGrade', s.NVarChar(50), qualityGrade || 'Grade-A')
        .input('MoisturePct', s.Decimal(5, 2), moisturePct ?? null)
        .input('ConfirmedBy', s.Int, req.user.userId)
        .input('PhotoUrl', s.NVarChar(300), photoUrl || null)
        .input('Remarks', s.NVarChar(400), remarks || null)
        .input('CreatedBy', s.Int, req.user.userId)
        .query(`
          INSERT INTO dbo.PanHarvestRecords
            (CycleId, PanId, HarvestDate, QuantityMT, QualityGrade, MoisturePct, SupervisorConfirmed, ConfirmedBy, ConfirmedAt, PhotoUrl, Remarks, CreatedBy)
          OUTPUT INSERTED.*
          VALUES
            (@CycleId, @PanId, @HarvestDate, @QuantityMT, @QualityGrade, @MoisturePct, 1, @ConfirmedBy, SYSUTCDATETIME(), @PhotoUrl, @Remarks, @CreatedBy)
        `);

      await new s.Request(tx)
        .input('CycleId', s.Int, cycleId)
        .input('UserId', s.Int, req.user.userId)
        .input('HDate', s.Date, hDate)
        .query(`
          UPDATE dbo.PanProductionCycles
          SET SupervisorConfirmedHarvest = 1, ConfirmedBy = @UserId, ConfirmedAt = SYSUTCDATETIME(),
              HarvestStartDate = ISNULL(HarvestStartDate, @HDate),
              CycleStatus = CASE WHEN CycleStatus IN ('PREPARATION','FILLING','CRYSTALLIZING','READY_FOR_HARVEST') THEN 'HARVESTING' ELSE CycleStatus END,
              UpdatedAt = SYSUTCDATETIME()
          WHERE CycleId = @CycleId
        `);

      await logAudit({ transaction: tx, userId: req.user.userId, username: req.user.username, action: 'CONFIRM_HARVEST', module: 'PanHarvestRecords', recordId: hIns.recordset[0].HarvestId, newValue: hIns.recordset[0], ipAddress: req.clientIp });
      return hIns.recordset[0];
    });

    res.status(201).json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
}

async function listHarvests(req, res, next) {
  try {
    const panId = req.query.panId ? parseInt(req.query.panId, 10) : null;
    const r = await executeQuery(
      `SELECT h.*, p.PanCode, p.PanName, c.CycleNumber, u.FullName AS ConfirmedByName
       FROM dbo.PanHarvestRecords h
       INNER JOIN dbo.Pans p ON p.PanId = h.PanId
       INNER JOIN dbo.PanProductionCycles c ON c.CycleId = h.CycleId
       LEFT JOIN dbo.Users u ON u.UserId = h.ConfirmedBy
       WHERE (@PanId IS NULL OR h.PanId = @PanId)
       ORDER BY h.HarvestDate DESC, h.HarvestId DESC`,
      [{ name: 'PanId', type: sql.Int, value: panId }]
    );
    res.json({ success: true, data: r.recordset });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  listCycles,
  createCycle,
  updateCycle,
  confirmHarvest,
  listHarvests,
};
