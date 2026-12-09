const { getPool, sql } = require('../config/db');

exports.getCycles = async (req, res, next) => {
  try {
    const pool = await getPool();
    const { status, location } = req.query;
    const result = await pool.request()
      .input('status', sql.NVarChar(30), status || null)
      .input('location', sql.NVarChar(150), location || null)
      .query(`
        SELECT c.*,
               cr.PanNumber AS CrystallizerPanNumber, cr.PanName AS CrystallizerPanName, cr.Location,
               pt.PanNumber AS PatthyPanNumber, pt.PanName AS PatthyPanName,
               u.FullName AS SupervisorName
        FROM dbo.CrystallizerCycles c
        INNER JOIN dbo.Saltpans cr ON c.CrystallizerPanId = cr.SaltpanId
        INNER JOIN dbo.Saltpans pt ON c.PatthyPanId = pt.SaltpanId
        LEFT JOIN dbo.Users u ON c.SupervisorId = u.UserId
        WHERE (@status IS NULL OR c.CycleStatus = @status)
          AND (@location IS NULL OR cr.Location = @location)
        ORDER BY c.ReminderDate ASC, c.CreatedAt DESC;
      `);
    res.json({ success: true, data: result.recordset });
  } catch (err) {
    next(err);
  }
};

exports.createCycle = async (req, res, next) => {
  try {
    const pool = await getPool();
    const { crystallizerPanId, patthyPanId, startingDegree = 24, actualStartDate, actualStartTime } = req.body;

    if (!crystallizerPanId || !patthyPanId || !actualStartDate) {
      return res.status(400).json({ success: false, message: 'crystallizerPanId, patthyPanId, and actualStartDate are required' });
    }

    // Prevent duplicate active cycle for same crystallizer + patthy
    const dup = await pool.request()
      .input('crId', sql.Int, crystallizerPanId)
      .input('ptId', sql.Int, patthyPanId)
      .query(`
        SELECT TOP 1 CycleId FROM dbo.CrystallizerCycles
        WHERE CrystallizerPanId = @crId AND PatthyPanId = @ptId
          AND CycleStatus NOT IN ('COMPLETED')
      `);

    if (dup.recordset.length > 0) {
      return res.status(409).json({ success: false, message: 'An active cycle already exists for this Crystallizer and Patthy.' });
    }

    const result = await pool.request()
      .input('CrystallizerPanId', sql.Int, crystallizerPanId)
      .input('PatthyPanId', sql.Int, patthyPanId)
      .input('StartingDegree', sql.Decimal(5, 2), startingDegree)
      .input('ActualStartDate', sql.Date, actualStartDate)
      .input('ActualStartTime', sql.NVarChar(16), actualStartTime || null)
      .input('SupervisorId', sql.Int, req.user.userId)
      .query(`
        INSERT INTO dbo.CrystallizerCycles (
          CrystallizerPanId, PatthyPanId, StartingDegree, ActualStartDate, ActualStartTime, CycleStatus, SupervisorId
        )
        OUTPUT INSERTED.*
        VALUES (
          @CrystallizerPanId, @PatthyPanId, @StartingDegree, @ActualStartDate, TRY_CAST(@ActualStartTime AS TIME(0)), 'CYCLE ACTIVE', @SupervisorId
        );
      `);

    res.status(201).json({ success: true, message: 'Crystallizer 15-day cycle started', data: result.recordset[0] });
  } catch (err) {
    next(err);
  }
};

exports.updateCycleStatus = async (req, res, next) => {
  try {
    const pool = await getPool();
    const cycleId = Number(req.params.id);
    const { cycleStatus, inspectionNotes } = req.body;

    const validStatuses = ['NOT STARTED', 'BRINE RECEIVED', 'CYCLE ACTIVE', 'DUE FOR REVIEW', 'OVERDUE', 'INSPECTED', 'HARVESTING', 'COMPLETED'];
    if (!validStatuses.includes(cycleStatus)) {
      return res.status(400).json({ success: false, message: 'Invalid cycleStatus' });
    }

    const isInspection = cycleStatus === 'INSPECTED';
    const isManagerVerify = ['HARVESTING', 'COMPLETED'].includes(cycleStatus);

    await pool.request()
      .input('CycleId', sql.Int, cycleId)
      .input('CycleStatus', sql.NVarChar(30), cycleStatus)
      .input('InspectionNotes', sql.NVarChar(1000), inspectionNotes || null)
      .input('UserId', sql.Int, req.user.userId)
      .input('IsInspection', sql.Bit, isInspection ? 1 : 0)
      .input('IsManagerVerify', sql.Bit, isManagerVerify ? 1 : 0)
      .query(`
        UPDATE dbo.CrystallizerCycles
        SET CycleStatus = @CycleStatus,
            InspectionNotes = COALESCE(@InspectionNotes, InspectionNotes),
            InspectedBy = CASE WHEN @IsInspection = 1 THEN @UserId ELSE InspectedBy END,
            InspectedAt = CASE WHEN @IsInspection = 1 THEN SYSUTCDATETIME() ELSE InspectedAt END,
            ManagerVerifiedBy = CASE WHEN @IsManagerVerify = 1 THEN @UserId ELSE ManagerVerifiedBy END,
            ManagerVerifiedAt = CASE WHEN @IsManagerVerify = 1 THEN SYSUTCDATETIME() ELSE ManagerVerifiedAt END,
            UpdatedAt = SYSUTCDATETIME()
        WHERE CycleId = @CycleId;
      `);

    res.json({ success: true, message: `Cycle updated to ${cycleStatus}` });
  } catch (err) {
    next(err);
  }
};
