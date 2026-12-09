const { getPool, sql } = require('../config/db');

/**
 * Default 17 sequential Pump degree stages (7° Bé to 24° Bé)
 */
const DEFAULT_PUMP_STAGES = Array.from({ length: 17 }, (_, i) => ({
  stageNumber: i + 1,
  minDegree: 7 + i,
  maxDegree: 8 + i,
  stageLabel: `Stage ${i + 1} (${7 + i}° - ${8 + i}° Bé)`,
}));

exports.getTargets = async (req, res, next) => {
  try {
    const pool = await getPool();
    const { saltpanId, location, panCategory, page = 1, limit = 50 } = req.query;
    const offset = (Number(page) - 1) * Number(limit);

    const request = pool.request();
    request.input('saltpanId', sql.Int, saltpanId ? Number(saltpanId) : null);
    request.input('location', sql.NVarChar(150), location || null);
    request.input('panCategory', sql.NVarChar(30), panCategory || null);
    request.input('offset', sql.Int, offset);
    request.input('limit', sql.Int, Number(limit));

    const result = await request.query(`
      SELECT t.*, s.PanNumber, s.PanName, s.Location, s.PanType,
             d.Unit, d.PanLength, d.PanWidth, d.PanHeight, d.PanDepth,
             d.ExpectedWaterDepth, d.ExpectedBedHeight,
             d.VerticalLineCount, d.HorizontalLineCount,
             d.VerticalSpacing, d.HorizontalSpacing,
             d.ExpectedCompletedLines, d.TotalPanArea, d.TotalGridCells, d.OperationalStatus
      FROM dbo.PanTargets t
      INNER JOIN dbo.Saltpans s ON t.SaltpanId = s.SaltpanId
      LEFT JOIN dbo.PanDimensions d ON d.TargetId = t.TargetId
      WHERE t.IsActive = 1
        AND (@saltpanId IS NULL OR t.SaltpanId = @saltpanId)
        AND (@location IS NULL OR s.Location = @location)
        AND (@panCategory IS NULL OR t.PanCategory = @panCategory)
      ORDER BY s.Location, s.PanNumber
      OFFSET @offset ROWS FETCH NEXT @limit ROWS ONLY;
    `);

    res.json({ success: true, data: result.recordset });
  } catch (err) {
    next(err);
  }
};

exports.getTargetByPan = async (req, res, next) => {
  try {
    const pool = await getPool();
    const saltpanId = Number(req.params.saltpanId);
    const targetRes = await pool.request()
      .input('saltpanId', sql.Int, saltpanId)
      .query(`
        SELECT TOP 1 t.*, s.PanNumber, s.PanName, s.Location
        FROM dbo.PanTargets t
        INNER JOIN dbo.Saltpans s ON t.SaltpanId = s.SaltpanId
        WHERE t.SaltpanId = @saltpanId AND t.IsActive = 1
        ORDER BY t.EffectiveDate DESC, t.TargetId DESC;
      `);

    if (targetRes.recordset.length === 0) {
      return res.json({ success: true, data: null });
    }

    const target = targetRes.recordset[0];
    const [stagesRes, dimRes, historyRes] = await Promise.all([
      pool.request().input('targetId', sql.Int, target.TargetId)
        .query('SELECT * FROM dbo.PanTargetDegreeStages WHERE TargetId = @targetId ORDER BY StageNumber'),
      pool.request().input('targetId', sql.Int, target.TargetId)
        .query('SELECT * FROM dbo.PanDimensions WHERE TargetId = @targetId'),
      pool.request().input('saltpanId', sql.Int, saltpanId)
        .query(`
          SELECT v.*, u.FullName AS UpdatedByName
          FROM dbo.PanTargetVersions v
          LEFT JOIN dbo.Users u ON v.UpdatedBy = u.UserId
          WHERE v.SaltpanId = @saltpanId
          ORDER BY v.UpdatedAt DESC
        `),
    ]);

    res.json({
      success: true,
      data: {
        ...target,
        degreeStages: stagesRes.recordset,
        dimensions: dimRes.recordset[0] || null,
        versionHistory: historyRes.recordset,
      },
    });
  } catch (err) {
    next(err);
  }
};

exports.upsertTarget = async (req, res, next) => {
  const pool = await getPool();
  const transaction = new sql.Transaction(pool);
  try {
    const {
      saltpanId, panCategory = 'PATTHY',
      pumpStartDegree = 7, pumpEndDegree = 24, headDegreeTarget, tailDegreeTarget,
      expectedTransferDate, actualTransferDate,
      patthyMinDegree = 24, patthyMaxDegree = 26, patthyPoisonThreshold = 26,
      tempMin, tempMax, waterLevelMinCm, waterLevelMaxCm,
      brineDensityMin, brineDensityMax, saltBedThicknessTarget,
      expectedProductionMT, expectedLabourCount, dailyRakingTarget, harvestingTarget,
      qualityParameters, effectiveDate, reason = 'Target configuration update',
      degreeStages, dimensions,
    } = req.body;

    if (!saltpanId) {
      return res.status(400).json({ success: false, message: 'saltpanId is required' });
    }

    await transaction.begin();

    // Check existing active target for version history
    const prevRes = await new sql.Request(transaction)
      .input('saltpanId', sql.Int, saltpanId)
      .query('SELECT TOP 1 * FROM dbo.PanTargets WHERE SaltpanId = @saltpanId AND IsActive = 1 ORDER BY TargetId DESC');

    const prevTarget = prevRes.recordset[0] || null;
    const nextVersion = prevTarget ? prevTarget.VersionNumber + 1 : 1;

    if (prevTarget) {
      await new sql.Request(transaction)
        .input('targetId', sql.Int, prevTarget.TargetId)
        .query('UPDATE dbo.PanTargets SET IsActive = 0, UpdatedAt = SYSUTCDATETIME() WHERE TargetId = @targetId');
    }

    const effDate = effectiveDate || new Date().toISOString().slice(0, 10);

    const insertRes = await new sql.Request(transaction)
      .input('SaltpanId', sql.Int, saltpanId)
      .input('PanCategory', sql.NVarChar(30), panCategory)
      .input('PumpStartDegree', sql.Decimal(5, 2), pumpStartDegree)
      .input('PumpEndDegree', sql.Decimal(5, 2), pumpEndDegree)
      .input('HeadDegreeTarget', sql.Decimal(5, 2), headDegreeTarget ?? null)
      .input('TailDegreeTarget', sql.Decimal(5, 2), tailDegreeTarget ?? null)
      .input('ExpectedTransferDate', sql.Date, expectedTransferDate || null)
      .input('ActualTransferDate', sql.Date, actualTransferDate || null)
      .input('PatthyMinDegree', sql.Decimal(5, 2), patthyMinDegree)
      .input('PatthyMaxDegree', sql.Decimal(5, 2), patthyMaxDegree)
      .input('PatthyPoisonThreshold', sql.Decimal(5, 2), patthyPoisonThreshold)
      .input('TempMin', sql.Decimal(5, 2), tempMin ?? null)
      .input('TempMax', sql.Decimal(5, 2), tempMax ?? null)
      .input('WaterLevelMinCm', sql.Decimal(10, 2), waterLevelMinCm ?? null)
      .input('WaterLevelMaxCm', sql.Decimal(10, 2), waterLevelMaxCm ?? null)
      .input('BrineDensityMin', sql.Decimal(5, 2), brineDensityMin ?? null)
      .input('BrineDensityMax', sql.Decimal(5, 2), brineDensityMax ?? null)
      .input('SaltBedThicknessTarget', sql.Decimal(10, 2), saltBedThicknessTarget ?? null)
      .input('ExpectedProductionMT', sql.Decimal(12, 3), expectedProductionMT ?? null)
      .input('ExpectedLabourCount', sql.Int, expectedLabourCount ?? null)
      .input('DailyRakingTarget', sql.Int, dailyRakingTarget ?? null)
      .input('HarvestingTarget', sql.Decimal(12, 3), harvestingTarget ?? null)
      .input('QualityParameters', sql.NVarChar(500), qualityParameters || null)
      .input('EffectiveDate', sql.Date, effDate)
      .input('VersionNumber', sql.Int, nextVersion)
      .input('UserId', sql.Int, req.user?.userId || null)
      .query(`
        INSERT INTO dbo.PanTargets (
          SaltpanId, PanCategory, PumpStartDegree, PumpEndDegree, HeadDegreeTarget, TailDegreeTarget,
          ExpectedTransferDate, ActualTransferDate, PatthyMinDegree, PatthyMaxDegree, PatthyPoisonThreshold,
          TempMin, TempMax, WaterLevelMinCm, WaterLevelMaxCm, BrineDensityMin, BrineDensityMax,
          SaltBedThicknessTarget, ExpectedProductionMT, ExpectedLabourCount, DailyRakingTarget,
          HarvestingTarget, QualityParameters, EffectiveDate, VersionNumber, IsActive, CreatedBy, UpdatedBy
        )
        OUTPUT INSERTED.TargetId
        VALUES (
          @SaltpanId, @PanCategory, @PumpStartDegree, @PumpEndDegree, @HeadDegreeTarget, @TailDegreeTarget,
          @ExpectedTransferDate, @ActualTransferDate, @PatthyMinDegree, @PatthyMaxDegree, @PatthyPoisonThreshold,
          @TempMin, @TempMax, @WaterLevelMinCm, @WaterLevelMaxCm, @BrineDensityMin, @BrineDensityMax,
          @SaltBedThicknessTarget, @ExpectedProductionMT, @ExpectedLabourCount, @DailyRakingTarget,
          @HarvestingTarget, @QualityParameters, @EffectiveDate, @VersionNumber, 1, @UserId, @UserId
        );
      `);

    const targetId = insertRes.recordset[0].TargetId;

    // Insert degree stages (default 17 stages for PUMP if not provided)
    const stagesToInsert = Array.isArray(degreeStages) && degreeStages.length > 0
      ? degreeStages
      : (panCategory === 'PUMP' ? DEFAULT_PUMP_STAGES : []);

    for (const st of stagesToInsert) {
      await new sql.Request(transaction)
        .input('TargetId', sql.Int, targetId)
        .input('StageNumber', sql.Int, st.stageNumber)
        .input('MinDegree', sql.Decimal(5, 2), st.minDegree)
        .input('MaxDegree', sql.Decimal(5, 2), st.maxDegree)
        .input('StageLabel', sql.NVarChar(50), st.stageLabel || `Stage ${st.stageNumber}`)
        .query(`
          INSERT INTO dbo.PanTargetDegreeStages (TargetId, StageNumber, MinDegree, MaxDegree, StageLabel)
          VALUES (@TargetId, @StageNumber, @MinDegree, @MaxDegree, @StageLabel);
        `);
    }

    // Insert dimensions if provided
    if (dimensions) {
      await new sql.Request(transaction)
        .input('TargetId', sql.Int, targetId)
        .input('SaltpanId', sql.Int, saltpanId)
        .input('Unit', sql.NVarChar(10), dimensions.unit || 'm')
        .input('PanLength', sql.Decimal(10, 3), dimensions.panLength || 0)
        .input('PanWidth', sql.Decimal(10, 3), dimensions.panWidth || 0)
        .input('PanHeight', sql.Decimal(10, 3), dimensions.panHeight || 0)
        .input('PanDepth', sql.Decimal(10, 3), dimensions.panDepth || 0)
        .input('ExpectedWaterDepth', sql.Decimal(10, 3), dimensions.expectedWaterDepth ?? null)
        .input('ExpectedBedHeight', sql.Decimal(10, 3), dimensions.expectedBedHeight ?? null)
        .input('VerticalLineCount', sql.Int, dimensions.verticalLineCount || 0)
        .input('HorizontalLineCount', sql.Int, dimensions.horizontalLineCount || 0)
        .input('VerticalSpacing', sql.Decimal(10, 3), dimensions.verticalSpacing ?? null)
        .input('HorizontalSpacing', sql.Decimal(10, 3), dimensions.horizontalSpacing ?? null)
        .input('ExpectedCompletedLines', sql.Int, dimensions.expectedCompletedLines ?? null)
        .input('OperationalStatus', sql.NVarChar(30), dimensions.operationalStatus || 'ACTIVE')
        .query(`
          INSERT INTO dbo.PanDimensions (
            TargetId, SaltpanId, Unit, PanLength, PanWidth, PanHeight, PanDepth,
            ExpectedWaterDepth, ExpectedBedHeight, VerticalLineCount, HorizontalLineCount,
            VerticalSpacing, HorizontalSpacing, ExpectedCompletedLines, OperationalStatus
          )
          VALUES (
            @TargetId, @SaltpanId, @Unit, @PanLength, @PanWidth, @PanHeight, @PanDepth,
            @ExpectedWaterDepth, @ExpectedBedHeight, @VerticalLineCount, @HorizontalLineCount,
            @VerticalSpacing, @HorizontalSpacing, @ExpectedCompletedLines, @OperationalStatus
          );
        `);
    }

    // Record immutable version history
    await new sql.Request(transaction)
      .input('TargetId', sql.Int, targetId)
      .input('SaltpanId', sql.Int, saltpanId)
      .input('VersionNumber', sql.Int, nextVersion)
      .input('PreviousTargetJson', sql.NVarChar(sql.MAX), prevTarget ? JSON.stringify(prevTarget) : null)
      .input('NewTargetJson', sql.NVarChar(sql.MAX), JSON.stringify(req.body))
      .input('Reason', sql.NVarChar(500), reason)
      .input('EffectiveDate', sql.Date, effDate)
      .input('UpdatedBy', sql.Int, req.user?.userId || null)
      .query(`
        INSERT INTO dbo.PanTargetVersions (
          TargetId, SaltpanId, VersionNumber, PreviousTargetJson, NewTargetJson, Reason, EffectiveDate, UpdatedBy
        )
        VALUES (
          @TargetId, @SaltpanId, @VersionNumber, @PreviousTargetJson, @NewTargetJson, @Reason, @EffectiveDate, @UpdatedBy
        );
      `);

    await transaction.commit();
    res.status(201).json({ success: true, message: 'Pan target saved', data: { targetId, versionNumber: nextVersion } });
  } catch (err) {
    try { await transaction.rollback(); } catch (_) {}
    next(err);
  }
};
