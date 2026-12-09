const { executeQuery, withTransaction, sql } = require('../config/db');
const ApiError = require('../utils/apiError');
const { CONVERSION } = require('../models/constants');
const { logAudit } = require('../utils/auditLogger');
const { triggerAlert } = require('../services/alertService');
const { acresToHectares, round } = require('../utils/calculations');

function pad2(n) {
  return String(n).padStart(2, '0');
}

/**
 * Helper: Build PanGridLines and PanGridCells for a given LayoutVersionId inside a SQL transaction.
 */
async function generateGridGeometry(tx, { layoutVersionId, panId, panCode, verticalLines, horizontalLines, verticalSpacingM, horizontalSpacingM, lengthM, widthM }) {
  for (let vi = 1; vi <= verticalLines; vi += 1) {
    const lineCode = `${panCode}-V${pad2(vi)}`;
    await new sql.Request(tx)
      .input('LayoutVersionId', sql.Int, layoutVersionId)
      .input('PanId', sql.Int, panId)
      .input('Axis', sql.NVarChar(15), 'VERTICAL')
      .input('LineIndex', sql.Int, vi)
      .input('LineCode', sql.NVarChar(40), lineCode)
      .input('SpacingM', sql.Decimal(8, 2), verticalSpacingM)
      .input('LengthM', sql.Decimal(10, 2), widthM)
      .query(`
        INSERT INTO dbo.PanGridLines (LayoutVersionId, PanId, Axis, LineIndex, LineCode, SpacingM, LengthM)
        VALUES (@LayoutVersionId, @PanId, @Axis, @LineIndex, @LineCode, @SpacingM, @LengthM)
      `);
  }

  for (let hi = 1; hi <= horizontalLines; hi += 1) {
    const lineCode = `${panCode}-H${pad2(hi)}`;
    await new sql.Request(tx)
      .input('LayoutVersionId', sql.Int, layoutVersionId)
      .input('PanId', sql.Int, panId)
      .input('Axis', sql.NVarChar(15), 'HORIZONTAL')
      .input('LineIndex', sql.Int, hi)
      .input('LineCode', sql.NVarChar(40), lineCode)
      .input('SpacingM', sql.Decimal(8, 2), horizontalSpacingM)
      .input('LengthM', sql.Decimal(10, 2), lengthM)
      .query(`
        INSERT INTO dbo.PanGridLines (LayoutVersionId, PanId, Axis, LineIndex, LineCode, SpacingM, LengthM)
        VALUES (@LayoutVersionId, @PanId, @Axis, @LineIndex, @LineCode, @SpacingM, @LengthM)
      `);
  }

  let seq = 1;
  for (let r = 1; r <= horizontalLines; r += 1) {
    for (let c = 1; c <= verticalLines; c += 1) {
      const cellCode = `${panCode}-C${pad2(seq)}`;
      await new sql.Request(tx)
        .input('LayoutVersionId', sql.Int, layoutVersionId)
        .input('PanId', sql.Int, panId)
        .input('CellCode', sql.NVarChar(50), cellCode)
        .input('RowIndex', sql.Int, r)
        .input('ColIndex', sql.Int, c)
        .input('RowLabel', sql.NVarChar(10), `R${r}`)
        .input('ColLabel', sql.NVarChar(10), `C${c}`)
        .input('WidthM', sql.Decimal(8, 2), verticalSpacingM)
        .input('LengthM', sql.Decimal(8, 2), horizontalSpacingM)
        .query(`
          INSERT INTO dbo.PanGridCells (LayoutVersionId, PanId, CellCode, RowIndex, ColIndex, RowLabel, ColLabel, WidthM, LengthM)
          VALUES (@LayoutVersionId, @PanId, @CellCode, @RowIndex, @ColIndex, @RowLabel, @ColLabel, @WidthM, @LengthM)
        `);
      seq += 1;
    }
  }
}

// ============================================================================
// SITES, AREAS, SECTIONS
// ============================================================================
async function listSites(req, res, next) {
  try {
    const r = await executeQuery(`
      SELECT s.*, u.FullName AS ManagerName,
             (SELECT COUNT(*) FROM dbo.Areas a WHERE a.SiteId = s.SiteId AND a.IsActive = 1) AS AreaCount,
             (SELECT COUNT(*) FROM dbo.Pans p WHERE p.SiteId = s.SiteId AND p.IsActive = 1) AS PanCount
      FROM dbo.Sites s
      LEFT JOIN dbo.Users u ON u.UserId = s.ManagerUserId
      WHERE s.IsActive = 1
      ORDER BY s.SiteCode
    `);
    res.json({ success: true, data: r.recordset });
  } catch (err) {
    next(err);
  }
}

async function createSite(req, res, next) {
  try {
    const { siteCode, siteName, location, totalAreaAcres = 100, managerUserId = null, status = 'ACTIVE', remarks = null } = req.body;
    const acres = Number(totalAreaAcres);
    const hectares = acresToHectares(acres);
    const created = await withTransaction(async (tx, s) => {
      const ins = await new s.Request(tx)
        .input('SiteCode', s.NVarChar(30), siteCode)
        .input('SiteName', s.NVarChar(150), siteName)
        .input('Location', s.NVarChar(150), location)
        .input('Acres', s.Decimal(12, 4), acres)
        .input('Hectares', s.Decimal(12, 4), hectares)
        .input('ManagerUserId', s.Int, managerUserId || null)
        .input('Status', s.NVarChar(20), status)
        .input('Remarks', s.NVarChar(400), remarks)
        .query(`
          INSERT INTO dbo.Sites (SiteCode, SiteName, Location, TotalAreaAcres, TotalAreaHectares, ManagerUserId, Status, Remarks)
          OUTPUT INSERTED.*
          VALUES (@SiteCode, @SiteName, @Location, @Acres, @Hectares, @ManagerUserId, @Status, @Remarks)
        `);
      await logAudit({ transaction: tx, userId: req.user.userId, username: req.user.username, action: 'CREATE', module: 'Sites', recordId: ins.recordset[0].SiteId, newValue: ins.recordset[0], ipAddress: req.clientIp });
      return ins.recordset[0];
    });
    res.status(201).json({ success: true, data: created });
  } catch (err) {
    next(err);
  }
}

async function updateSite(req, res, next) {
  try {
    const id = parseInt(req.params.id, 10);
    const { siteCode, siteName, location, totalAreaAcres, managerUserId, status, remarks } = req.body;
    const acres = Number(totalAreaAcres);
    const hectares = acresToHectares(acres);
    const updated = await withTransaction(async (tx, s) => {
      const prev = await new s.Request(tx).input('Id', s.Int, id).query(`SELECT * FROM dbo.Sites WHERE SiteId = @Id`);
      if (!prev.recordset[0]) throw new ApiError(404, 'Site not found');
      const upd = await new s.Request(tx)
        .input('Id', s.Int, id)
        .input('SiteCode', s.NVarChar(30), siteCode)
        .input('SiteName', s.NVarChar(150), siteName)
        .input('Location', s.NVarChar(150), location)
        .input('Acres', s.Decimal(12, 4), acres)
        .input('Hectares', s.Decimal(12, 4), hectares)
        .input('ManagerUserId', s.Int, managerUserId || null)
        .input('Status', s.NVarChar(20), status || prev.recordset[0].Status)
        .input('Remarks', s.NVarChar(400), remarks || null)
        .query(`
          UPDATE dbo.Sites
          SET SiteCode=@SiteCode, SiteName=@SiteName, Location=@Location, TotalAreaAcres=@Acres,
              TotalAreaHectares=@Hectares, ManagerUserId=@ManagerUserId, Status=@Status, Remarks=@Remarks, UpdatedAt=SYSUTCDATETIME()
          OUTPUT INSERTED.* WHERE SiteId=@Id
        `);
      await logAudit({ transaction: tx, userId: req.user.userId, username: req.user.username, action: 'UPDATE', module: 'Sites', recordId: id, previousValue: prev.recordset[0], newValue: upd.recordset[0], ipAddress: req.clientIp });
      return upd.recordset[0];
    });
    res.json({ success: true, data: updated });
  } catch (err) {
    next(err);
  }
}

async function listAreas(req, res, next) {
  try {
    const siteId = req.query.siteId ? parseInt(req.query.siteId, 10) : null;
    const areaType = req.query.areaType || null;
    const r = await executeQuery(
      `SELECT a.*, st.SiteCode, st.SiteName,
              (SELECT COUNT(*) FROM dbo.Pans p WHERE p.AreaId = a.AreaId AND p.IsActive = 1) AS PanCount
       FROM dbo.Areas a
       INNER JOIN dbo.Sites st ON st.SiteId = a.SiteId
       WHERE a.IsActive = 1
         AND (@SiteId IS NULL OR a.SiteId = @SiteId)
         AND (@AreaType IS NULL OR a.AreaType = @AreaType)
       ORDER BY st.SiteCode, a.AreaCode`,
      [
        { name: 'SiteId', type: sql.Int, value: siteId },
        { name: 'AreaType', type: sql.NVarChar(30), value: areaType },
      ]
    );
    res.json({ success: true, data: r.recordset });
  } catch (err) {
    next(err);
  }
}

async function createArea(req, res, next) {
  try {
    const { siteId, areaCode, areaName, areaType, areaAcres = 10, status = 'ACTIVE' } = req.body;
    const acres = Number(areaAcres);
    const hectares = acresToHectares(acres);
    const created = await withTransaction(async (tx, s) => {
      const ins = await new s.Request(tx)
        .input('SiteId', s.Int, siteId)
        .input('AreaCode', s.NVarChar(30), areaCode)
        .input('AreaName', s.NVarChar(120), areaName)
        .input('AreaType', s.NVarChar(30), areaType)
        .input('AreaAcres', s.Decimal(12, 4), acres)
        .input('AreaHectares', s.Decimal(12, 4), hectares)
        .input('Status', s.NVarChar(20), status)
        .query(`
          INSERT INTO dbo.Areas (SiteId, AreaCode, AreaName, AreaType, AreaAcres, AreaHectares, Status)
          OUTPUT INSERTED.*
          VALUES (@SiteId, @AreaCode, @AreaName, @AreaType, @AreaAcres, @AreaHectares, @Status)
        `);
      await logAudit({ transaction: tx, userId: req.user.userId, username: req.user.username, action: 'CREATE', module: 'Areas', recordId: ins.recordset[0].AreaId, newValue: ins.recordset[0], ipAddress: req.clientIp });
      return ins.recordset[0];
    });
    res.status(201).json({ success: true, data: created });
  } catch (err) {
    next(err);
  }
}

async function listSections(req, res, next) {
  try {
    const areaId = req.query.areaId ? parseInt(req.query.areaId, 10) : null;
    const siteId = req.query.siteId ? parseInt(req.query.siteId, 10) : null;
    const r = await executeQuery(
      `SELECT sec.*, a.AreaCode, a.AreaName, a.AreaType, a.SiteId, st.SiteCode, st.SiteName, u.FullName AS SupervisorName
       FROM dbo.Sections sec
       INNER JOIN dbo.Areas a ON a.AreaId = sec.AreaId
       INNER JOIN dbo.Sites st ON st.SiteId = a.SiteId
       LEFT JOIN dbo.Users u ON u.UserId = sec.SupervisorUserId
       WHERE sec.IsActive = 1
         AND (@AreaId IS NULL OR sec.AreaId = @AreaId)
         AND (@SiteId IS NULL OR a.SiteId = @SiteId)
       ORDER BY st.SiteCode, a.AreaCode, sec.SectionCode`,
      [
        { name: 'AreaId', type: sql.Int, value: areaId },
        { name: 'SiteId', type: sql.Int, value: siteId },
      ]
    );
    res.json({ success: true, data: r.recordset });
  } catch (err) {
    next(err);
  }
}

async function createSection(req, res, next) {
  try {
    const { areaId, sectionCode, sectionName, supervisorUserId = null, status = 'ACTIVE' } = req.body;
    const created = await withTransaction(async (tx, s) => {
      const ins = await new s.Request(tx)
        .input('AreaId', s.Int, areaId)
        .input('SectionCode', s.NVarChar(30), sectionCode)
        .input('SectionName', s.NVarChar(120), sectionName)
        .input('SupervisorUserId', s.Int, supervisorUserId || null)
        .input('Status', s.NVarChar(20), status)
        .query(`
          INSERT INTO dbo.Sections (AreaId, SectionCode, SectionName, SupervisorUserId, Status)
          OUTPUT INSERTED.*
          VALUES (@AreaId, @SectionCode, @SectionName, @SupervisorUserId, @Status)
        `);
      await logAudit({ transaction: tx, userId: req.user.userId, username: req.user.username, action: 'CREATE', module: 'Sections', recordId: ins.recordset[0].SectionId, newValue: ins.recordset[0], ipAddress: req.clientIp });
      return ins.recordset[0];
    });
    res.status(201).json({ success: true, data: created });
  } catch (err) {
    next(err);
  }
}

// ============================================================================
// PANS & INTERACTIVE GRID MAPPING
// ============================================================================
async function listPans(req, res, next) {
  try {
    const siteId = req.query.siteId ? parseInt(req.query.siteId, 10) : null;
    const areaId = req.query.areaId ? parseInt(req.query.areaId, 10) : null;
    const sectionId = req.query.sectionId ? parseInt(req.query.sectionId, 10) : null;
    const panCategory = req.query.panCategory || null;
    const supervisorFilter = req.user.role === 'SUPERVISOR' ? req.user.userId : (req.query.supervisorId ? parseInt(req.query.supervisorId, 10) : null);

    const r = await executeQuery(
      `SELECT p.*, st.SiteCode, st.SiteName, a.AreaCode, a.AreaName, a.AreaType,
              sec.SectionCode, sec.SectionName, u.FullName AS SupervisorName,
              pl.CurrentVersionNumber,
              (SELECT TOP 1 rr.BrineDensityBe FROM dbo.ReservoirReadings rr WHERE rr.PanId = p.PanId ORDER BY rr.ReadingDate DESC, rr.ReadingId DESC) AS LatestResDensityBe,
              (SELECT TOP 1 rr.WaterLevelCm FROM dbo.ReservoirReadings rr WHERE rr.PanId = p.PanId ORDER BY rr.ReadingDate DESC, rr.ReadingId DESC) AS LatestResWaterLevelCm,
              (SELECT TOP 1 rr.TemperatureC FROM dbo.ReservoirReadings rr WHERE rr.PanId = p.PanId ORDER BY rr.ReadingDate DESC, rr.ReadingId DESC) AS LatestResTempC,
              (SELECT TOP 1 cr.BrineDensityBe FROM dbo.CrystallizerReadings cr WHERE cr.PanId = p.PanId ORDER BY cr.ReadingDate DESC, cr.ReadingId DESC) AS LatestCrysDensityBe,
              (SELECT TOP 1 cr.WaterLevelCm FROM dbo.CrystallizerReadings cr WHERE cr.PanId = p.PanId ORDER BY cr.ReadingDate DESC, cr.ReadingId DESC) AS LatestCrysWaterLevelCm,
              (SELECT TOP 1 cr.TemperatureC FROM dbo.CrystallizerReadings cr WHERE cr.PanId = p.PanId ORDER BY cr.ReadingDate DESC, cr.ReadingId DESC) AS LatestCrysTempC
       FROM dbo.Pans p
       INNER JOIN dbo.Sites st ON st.SiteId = p.SiteId
       INNER JOIN dbo.Areas a ON a.AreaId = p.AreaId
       LEFT JOIN dbo.Sections sec ON sec.SectionId = p.SectionId
       LEFT JOIN dbo.Users u ON u.UserId = p.SupervisorId
       LEFT JOIN dbo.PanLayouts pl ON pl.PanId = p.PanId
       WHERE p.IsActive = 1
         AND (@SiteId IS NULL OR p.SiteId = @SiteId)
         AND (@AreaId IS NULL OR p.AreaId = @AreaId)
         AND (@SectionId IS NULL OR p.SectionId = @SectionId)
         AND (@PanCategory IS NULL OR p.PanCategory = @PanCategory)
         AND (@SupId IS NULL OR p.SupervisorId = @SupId OR p.SupervisorId IS NULL)
       ORDER BY st.SiteCode, p.PanCode`,
      [
        { name: 'SiteId', type: sql.Int, value: siteId },
        { name: 'AreaId', type: sql.Int, value: areaId },
        { name: 'SectionId', type: sql.Int, value: sectionId },
        { name: 'PanCategory', type: sql.NVarChar(30), value: panCategory },
        { name: 'SupId', type: sql.Int, value: supervisorFilter },
      ]
    );
    res.json({ success: true, data: r.recordset });
  } catch (err) {
    next(err);
  }
}

async function createPan(req, res, next) {
  try {
    const b = req.body;
    const lenM = Number(b.lengthM);
    const widM = Number(b.widthM);
    const depM = Number(b.depthM || 0.35);
    const vLines = parseInt(b.verticalLines || 4, 10);
    const hLines = parseInt(b.horizontalLines || 4, 10);
    const vSpace = Number(b.verticalSpacingM || round(lenM / vLines, 2));
    const hSpace = Number(b.horizontalSpacingM || round(widM / hLines, 2));

    const totalSqM = round(lenM * widM, 2);
    const totalAcres = round(totalSqM / CONVERSION.SQM_PER_ACRE, 4);
    const totalHectares = round(totalSqM / CONVERSION.SQM_PER_HECTARE, 4);

    const created = await withTransaction(async (tx, s) => {
      const areaRes = await new s.Request(tx)
        .input('AreaId', s.Int, b.areaId)
        .query(`SELECT AreaId, SiteId, AreaType FROM dbo.Areas WHERE AreaId = @AreaId`);
      const area = areaRes.recordset[0];
      if (!area) throw new ApiError(404, 'Selected Area not found');

      let panCode = (b.panCode || '').trim().toUpperCase();
      if (!panCode) {
        const prefixMap = { RESERVOIR: 'RS', CONDENSER: 'CN', CRYSTALLIZER: 'CR', PATHWAY: 'PW', BUND: 'BD', DRAINAGE: 'DR', DRYING: 'DY', STORAGE: 'ST', LOADING: 'LD' };
        const prefix = prefixMap[area.AreaType] || 'PN';
        const cntRes = await new s.Request(tx).query(`SELECT ISNULL(MAX(PanId), 0) + 1 AS NextId FROM dbo.Pans`);
        panCode = `${prefix}-${pad2(cntRes.recordset[0].NextId)}`;
      }

      const ins = await new s.Request(tx)
        .input('PanCode', s.NVarChar(30), panCode)
        .input('PanName', s.NVarChar(150), b.panName)
        .input('SiteId', s.Int, b.siteId || area.SiteId)
        .input('AreaId', s.Int, b.areaId)
        .input('SectionId', s.Int, b.sectionId || null)
        .input('PanCategory', s.NVarChar(30), b.panCategory || area.AreaType)
        .input('LengthM', s.Decimal(10, 2), lenM)
        .input('WidthM', s.Decimal(10, 2), widM)
        .input('DepthM', s.Decimal(8, 2), depM)
        .input('TotalAreaSqM', s.Decimal(14, 2), totalSqM)
        .input('TotalAreaAcres', s.Decimal(12, 4), totalAcres)
        .input('TotalAreaHectares', s.Decimal(12, 4), totalHectares)
        .input('VerticalLines', s.Int, vLines)
        .input('HorizontalLines', s.Int, hLines)
        .input('VerticalSpacingM', s.Decimal(8, 2), vSpace)
        .input('HorizontalSpacingM', s.Decimal(8, 2), hSpace)
        .input('SupervisorId', s.Int, b.supervisorId || null)
        .input('OperationalStatus', s.NVarChar(20), b.operationalStatus || 'ACTIVE')
        .input('Remarks', s.NVarChar(500), b.remarks || null)
        .query(`
          INSERT INTO dbo.Pans
            (PanCode, PanName, SiteId, AreaId, SectionId, PanCategory, LengthM, WidthM, DepthM,
             TotalAreaSqM, TotalAreaAcres, TotalAreaHectares, VerticalLines, HorizontalLines,
             VerticalSpacingM, HorizontalSpacingM, SupervisorId, OperationalStatus, Remarks)
          OUTPUT INSERTED.*
          VALUES
            (@PanCode, @PanName, @SiteId, @AreaId, @SectionId, @PanCategory, @LengthM, @WidthM, @DepthM,
             @TotalAreaSqM, @TotalAreaAcres, @TotalAreaHectares, @VerticalLines, @HorizontalLines,
             @VerticalSpacingM, @HorizontalSpacingM, @SupervisorId, @OperationalStatus, @Remarks)
        `);
      const pan = ins.recordset[0];

      // Create PanLayout & Version 1
      const layRes = await new s.Request(tx)
        .input('PanId', s.Int, pan.PanId)
        .input('VLines', s.Int, vLines)
        .input('HLines', s.Int, hLines)
        .input('VSpace', s.Decimal(8, 2), vSpace)
        .input('HSpace', s.Decimal(8, 2), hSpace)
        .input('CreatedBy', s.Int, req.user.userId)
        .query(`
          INSERT INTO dbo.PanLayouts (PanId, CurrentVersionNumber, VerticalLines, HorizontalLines, VerticalSpacingM, HorizontalSpacingM, Notes, CreatedBy)
          OUTPUT INSERTED.LayoutId
          VALUES (@PanId, 1, @VLines, @HLines, @VSpace, @HSpace, 'Initial registration layout', @CreatedBy)
        `);

      const lvRes = await new s.Request(tx)
        .input('LayoutId', s.Int, layRes.recordset[0].LayoutId)
        .input('PanId', s.Int, pan.PanId)
        .input('VLines', s.Int, vLines)
        .input('HLines', s.Int, hLines)
        .input('VSpace', s.Decimal(8, 2), vSpace)
        .input('HSpace', s.Decimal(8, 2), hSpace)
        .input('CreatedBy', s.Int, req.user.userId)
        .query(`
          INSERT INTO dbo.PanLayoutVersions (LayoutId, PanId, VersionNumber, VerticalLines, HorizontalLines, VerticalSpacingM, HorizontalSpacingM, ChangeReason, IsActive, CreatedBy)
          OUTPUT INSERTED.LayoutVersionId
          VALUES (@LayoutId, @PanId, 1, @VLines, @HLines, @VSpace, @HSpace, 'Initial layout v1', 1, @CreatedBy)
        `);

      await generateGridGeometry(tx, {
        layoutVersionId: lvRes.recordset[0].LayoutVersionId,
        panId: pan.PanId,
        panCode: pan.PanCode,
        verticalLines: vLines,
        horizontalLines: hLines,
        verticalSpacingM: vSpace,
        horizontalSpacingM: hSpace,
        lengthM: lenM,
        widthM: widM,
      });

      await logAudit({ transaction: tx, userId: req.user.userId, username: req.user.username, action: 'CREATE', module: 'Pans', recordId: pan.PanId, newValue: pan, ipAddress: req.clientIp });
      return pan;
    });

    res.status(201).json({ success: true, data: created });
  } catch (err) {
    next(err);
  }
}

async function getPanGrid(req, res, next) {
  try {
    const panId = parseInt(req.params.panId, 10);
    const versionParam = req.query.versionNumber ? parseInt(req.query.versionNumber, 10) : null;

    const panRes = await executeQuery(
      `SELECT p.*, st.SiteCode, st.SiteName, a.AreaCode, a.AreaName, a.AreaType, u.FullName AS SupervisorName
       FROM dbo.Pans p
       INNER JOIN dbo.Sites st ON st.SiteId = p.SiteId
       INNER JOIN dbo.Areas a ON a.AreaId = p.AreaId
       LEFT JOIN dbo.Users u ON u.UserId = p.SupervisorId
       WHERE p.PanId = @PanId`,
      [{ name: 'PanId', type: sql.Int, value: panId }]
    );
    const pan = panRes.recordset[0];
    if (!pan) throw new ApiError(404, 'Pan not found');

    const versionsRes = await executeQuery(
      `SELECT lv.*, u.FullName AS CreatedByName
       FROM dbo.PanLayoutVersions lv
       INNER JOIN dbo.Users u ON u.UserId = lv.CreatedBy
       WHERE lv.PanId = @PanId
       ORDER BY lv.VersionNumber DESC`,
      [{ name: 'PanId', type: sql.Int, value: panId }]
    );
    const versions = versionsRes.recordset;
    const selectedVersion = versionParam
      ? versions.find((v) => v.VersionNumber === versionParam)
      : (versions.find((v) => v.IsActive) || versions[0]);

    let lines = [];
    let cells = [];
    if (selectedVersion) {
      const lRes = await executeQuery(
        `SELECT * FROM dbo.PanGridLines WHERE LayoutVersionId = @LvId ORDER BY Axis, LineIndex`,
        [{ name: 'LvId', type: sql.Int, value: selectedVersion.LayoutVersionId }]
      );
      lines = lRes.recordset;

      const cRes = await executeQuery(
        `SELECT c.*,
                (SELECT TOP 1 m.DepthCm FROM dbo.PanMeasurements m WHERE m.CellId = c.CellId ORDER BY m.MeasurementDate DESC, m.MeasurementId DESC) AS LatestDepthCm,
                (SELECT TOP 1 m.BrineLevelCm FROM dbo.PanMeasurements m WHERE m.CellId = c.CellId ORDER BY m.MeasurementDate DESC, m.MeasurementId DESC) AS LatestBrineLevelCm,
                (SELECT TOP 1 m.BrineDensityBe FROM dbo.PanMeasurements m WHERE m.CellId = c.CellId ORDER BY m.MeasurementDate DESC, m.MeasurementId DESC) AS LatestDensityBe,
                (SELECT TOP 1 m.SaltThicknessCm FROM dbo.PanMeasurements m WHERE m.CellId = c.CellId ORDER BY m.MeasurementDate DESC, m.MeasurementId DESC) AS LatestSaltThicknessCm,
                (SELECT TOP 1 m.BedCondition FROM dbo.PanMeasurements m WHERE m.CellId = c.CellId ORDER BY m.MeasurementDate DESC, m.MeasurementId DESC) AS LatestBedCondition,
                (SELECT TOP 1 m.Remarks FROM dbo.PanMeasurements m WHERE m.CellId = c.CellId ORDER BY m.MeasurementDate DESC, m.MeasurementId DESC) AS LatestRemarks
         FROM dbo.PanGridCells c
         WHERE c.LayoutVersionId = @LvId
         ORDER BY c.RowIndex, c.ColIndex`,
        [{ name: 'LvId', type: sql.Int, value: selectedVersion.LayoutVersionId }]
      );
      cells = cRes.recordset;
    }

    res.json({
      success: true,
      data: {
        pan,
        versions,
        activeVersion: selectedVersion || null,
        lines,
        cells,
      },
    });
  } catch (err) {
    next(err);
  }
}

async function createGridLayoutVersion(req, res, next) {
  try {
    const panId = parseInt(req.params.panId, 10);
    const { verticalLines, horizontalLines, verticalSpacingM, horizontalSpacingM, changeReason } = req.body;

    const result = await withTransaction(async (tx, s) => {
      const panRes = await new s.Request(tx).input('PanId', s.Int, panId).query(`SELECT * FROM dbo.Pans WHERE PanId = @PanId`);
      const pan = panRes.recordset[0];
      if (!pan) throw new ApiError(404, 'Pan not found');

      let layRes = await new s.Request(tx).input('PanId', s.Int, panId).query(`SELECT * FROM dbo.PanLayouts WITH (UPDLOCK) WHERE PanId = @PanId`);
      if (!layRes.recordset[0]) {
        await new s.Request(tx)
          .input('PanId', s.Int, panId)
          .input('V', s.Int, verticalLines)
          .input('H', s.Int, horizontalLines)
          .input('VS', s.Decimal(8, 2), verticalSpacingM)
          .input('HS', s.Decimal(8, 2), horizontalSpacingM)
          .input('U', s.Int, req.user.userId)
          .query(`INSERT INTO dbo.PanLayouts (PanId, CurrentVersionNumber, VerticalLines, HorizontalLines, VerticalSpacingM, HorizontalSpacingM, CreatedBy) VALUES (@PanId, 0, @V, @H, @VS, @HS, @U)`);
        layRes = await new s.Request(tx).input('PanId', s.Int, panId).query(`SELECT * FROM dbo.PanLayouts WITH (UPDLOCK) WHERE PanId = @PanId`);
      }

      const layout = layRes.recordset[0];
      const nextVersion = Number(layout.CurrentVersionNumber) + 1;

      await new s.Request(tx)
        .input('PanId', s.Int, panId)
        .query(`UPDATE dbo.PanLayoutVersions SET IsActive = 0 WHERE PanId = @PanId`);

      const lvIns = await new s.Request(tx)
        .input('LayoutId', s.Int, layout.LayoutId)
        .input('PanId', s.Int, panId)
        .input('Ver', s.Int, nextVersion)
        .input('V', s.Int, verticalLines)
        .input('H', s.Int, horizontalLines)
        .input('VS', s.Decimal(8, 2), verticalSpacingM)
        .input('HS', s.Decimal(8, 2), horizontalSpacingM)
        .input('Reason', s.NVarChar(300), changeReason || `Layout updated to v${nextVersion}`)
        .input('CreatedBy', s.Int, req.user.userId)
        .query(`
          INSERT INTO dbo.PanLayoutVersions (LayoutId, PanId, VersionNumber, VerticalLines, HorizontalLines, VerticalSpacingM, HorizontalSpacingM, ChangeReason, IsActive, CreatedBy)
          OUTPUT INSERTED.*
          VALUES (@LayoutId, @PanId, @Ver, @V, @H, @VS, @HS, @Reason, 1, @CreatedBy)
        `);
      const lv = lvIns.recordset[0];

      await new s.Request(tx)
        .input('LayoutId', s.Int, layout.LayoutId)
        .input('PanId', s.Int, panId)
        .input('Ver', s.Int, nextVersion)
        .input('V', s.Int, verticalLines)
        .input('H', s.Int, horizontalLines)
        .input('VS', s.Decimal(8, 2), verticalSpacingM)
        .input('HS', s.Decimal(8, 2), horizontalSpacingM)
        .query(`
          UPDATE dbo.PanLayouts SET CurrentVersionNumber=@Ver, VerticalLines=@V, HorizontalLines=@H, VerticalSpacingM=@VS, HorizontalSpacingM=@HS, UpdatedAt=SYSUTCDATETIME() WHERE LayoutId=@LayoutId;
          UPDATE dbo.Pans SET VerticalLines=@V, HorizontalLines=@H, VerticalSpacingM=@VS, HorizontalSpacingM=@HS, UpdatedAt=SYSUTCDATETIME() WHERE PanId=@PanId;
        `);

      await generateGridGeometry(tx, {
        layoutVersionId: lv.LayoutVersionId,
        panId,
        panCode: pan.PanCode,
        verticalLines,
        horizontalLines,
        verticalSpacingM,
        horizontalSpacingM,
        lengthM: Number(pan.LengthM),
        widthM: Number(pan.WidthM),
      });

      await logAudit({
        transaction: tx,
        userId: req.user.userId,
        username: req.user.username,
        action: 'LAYOUT_VERSION',
        module: 'PanLayoutVersions',
        recordId: lv.LayoutVersionId,
        previousValue: { version: layout.CurrentVersionNumber, v: layout.VerticalLines, h: layout.HorizontalLines },
        newValue: { version: nextVersion, v: verticalLines, h: horizontalLines },
        changeReason,
        ipAddress: req.clientIp,
      });

      return lv;
    });

    res.status(201).json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
}

async function listPanMeasurements(req, res, next) {
  try {
    const panId = parseInt(req.params.panId, 10);
    const cellId = req.query.cellId ? parseInt(req.query.cellId, 10) : null;
    const r = await executeQuery(
      `SELECT m.*, c.CellCode, lv.VersionNumber, u.FullName AS MeasuredByName
       FROM dbo.PanMeasurements m
       INNER JOIN dbo.PanLayoutVersions lv ON lv.LayoutVersionId = m.LayoutVersionId
       LEFT JOIN dbo.PanGridCells c ON c.CellId = m.CellId
       INNER JOIN dbo.Users u ON u.UserId = m.MeasuredBy
       WHERE m.PanId = @PanId AND (@CellId IS NULL OR m.CellId = @CellId)
       ORDER BY m.MeasurementDate DESC, m.MeasurementId DESC`,
      [
        { name: 'PanId', type: sql.Int, value: panId },
        { name: 'CellId', type: sql.Int, value: cellId },
      ]
    );
    res.json({ success: true, data: r.recordset });
  } catch (err) {
    next(err);
  }
}

async function createPanMeasurement(req, res, next) {
  try {
    const panId = parseInt(req.params.panId, 10);
    const b = req.body;

    const created = await withTransaction(async (tx, s) => {
      const panRes = await new s.Request(tx).input('PanId', s.Int, panId).query(`SELECT * FROM dbo.Pans WHERE PanId = @PanId`);
      const pan = panRes.recordset[0];
      if (!pan) throw new ApiError(404, 'Pan not found');

      let layoutVersionId = b.layoutVersionId;
      if (!layoutVersionId) {
        const lvRes = await new s.Request(tx).input('PanId', s.Int, panId).query(`SELECT TOP 1 LayoutVersionId FROM dbo.PanLayoutVersions WHERE PanId = @PanId AND IsActive = 1 ORDER BY VersionNumber DESC`);
        layoutVersionId = lvRes.recordset[0]?.LayoutVersionId;
      }
      if (!layoutVersionId) throw new ApiError(400, 'No active grid layout version for this pan');

      const ins = await new s.Request(tx)
        .input('PanId', s.Int, panId)
        .input('LvId', s.Int, layoutVersionId)
        .input('CellId', s.Int, b.cellId || null)
        .input('Date', s.Date, b.measurementDate || new Date().toISOString().slice(0, 10))
        .input('DepthCm', s.Decimal(8, 2), b.depthCm ?? null)
        .input('BrineLevelCm', s.Decimal(8, 2), b.brineLevelCm ?? null)
        .input('BrineDensityBe', s.Decimal(6, 2), b.brineDensityBe ?? null)
        .input('SaltThicknessCm', s.Decimal(6, 2), b.saltThicknessCm ?? null)
        .input('BedCondition', s.NVarChar(60), b.bedCondition || null)
        .input('Remarks', s.NVarChar(400), b.remarks || null)
        .input('MeasuredBy', s.Int, req.user.userId)
        .query(`
          INSERT INTO dbo.PanMeasurements (PanId, LayoutVersionId, CellId, MeasurementDate, DepthCm, BrineLevelCm, BrineDensityBe, SaltThicknessCm, BedCondition, Remarks, MeasuredBy)
          OUTPUT INSERTED.*
          VALUES (@PanId, @LvId, @CellId, @Date, @DepthCm, @BrineLevelCm, @BrineDensityBe, @SaltThicknessCm, @BedCondition, @Remarks, @MeasuredBy)
        `);

      if (b.cellId && b.cellStatus) {
        await new s.Request(tx)
          .input('CellId', s.Int, b.cellId)
          .input('CellStatus', s.NVarChar(20), b.cellStatus)
          .query(`UPDATE dbo.PanGridCells SET CellStatus = @CellStatus WHERE CellId = @CellId`);

        if (b.cellStatus === 'DAMAGED') {
          await triggerAlert({
            transaction: tx,
            alertKey: `BED_DAMAGE_CELL_${b.cellId}_${new Date().toISOString().slice(0, 10)}`,
            alertType: 'BED_DAMAGE',
            severity: 'HIGH',
            siteId: pan.SiteId,
            areaId: pan.AreaId,
            panId,
            title: `Pan Bed Damage Detected (${pan.PanCode})`,
            message: `Cell #${b.cellId} marked DAMAGED during inspection: ${b.remarks || b.bedCondition || 'Requires bed repair'}`,
            sourceModule: 'PanMeasurements',
            sourceRecordId: ins.recordset[0].MeasurementId,
          });
        }
      }

      await logAudit({ transaction: tx, userId: req.user.userId, username: req.user.username, action: 'CREATE', module: 'PanMeasurements', recordId: ins.recordset[0].MeasurementId, newValue: ins.recordset[0], ipAddress: req.clientIp });
      return ins.recordset[0];
    });

    res.status(201).json({ success: true, data: created });
  } catch (err) {
    next(err);
  }
}

async function uploadFieldPhoto(req, res, next) {
  try {
    if (!req.file) throw new ApiError(400, 'Photo file is required');
    const photoUrl = `/uploads/field-photos/${req.file.filename}`;
    res.status(201).json({
      success: true,
      data: {
        fileName: req.file.originalname,
        photoUrl,
        mimeType: req.file.mimetype,
        sizeBytes: req.file.size,
      },
    });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  listSites,
  createSite,
  updateSite,
  listAreas,
  createArea,
  listSections,
  createSection,
  listPans,
  createPan,
  getPanGrid,
  createGridLayoutVersion,
  listPanMeasurements,
  createPanMeasurement,
  uploadFieldPhoto,
};
