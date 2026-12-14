const { executeQuery, withTransaction, sql } = require('../config/db');
const ApiError = require('../utils/apiError');
const { logAudit } = require('../utils/auditLogger');
const { createNotification } = require('../utils/notificationHelper');
const { parsePagination, paginatedResponse } = require('../utils/queryPagination');
const { getSaltpanScopeFilter, hasSaltpanAccess } = require('../middleware/rbac');

async function listDensityReadings(req, res, next) {
  try {
    const { page, limit, offset } = parsePagination(req.query);
    const scope = getSaltpanScopeFilter(req.user, 'pr.SaltpanId');
    const conds = [scope.clause];
    const params = [
      { name: 'Offset', type: sql.Int, value: offset },
      { name: 'Limit', type: sql.Int, value: limit },
    ];
    if (req.query.saltpanId) {
      conds.push('pr.SaltpanId = @SaltpanId');
      params.push({ name: 'SaltpanId', type: sql.Int, value: parseInt(req.query.saltpanId, 10) });
    }
    if (req.query.startDate) {
      conds.push('pr.ReadingDate >= @StartDate');
      params.push({ name: 'StartDate', type: sql.Date, value: req.query.startDate });
    }
    if (req.query.endDate) {
      conds.push('pr.ReadingDate <= @EndDate');
      params.push({ name: 'EndDate', type: sql.Date, value: req.query.endDate });
    }
    if (req.query.abnormalOnly === 'true') {
      conds.push('pr.IsAbnormal = 1');
    }

    const whereSql = conds.join(' AND ');
    const countRes = await executeQuery(`SELECT COUNT(*) AS Total FROM dbo.PanReadings pr WHERE ${whereSql}`, params);
    const rowsRes = await executeQuery(
      `SELECT pr.*, s.Location, s.PanNumber, s.PanName, u.FullName AS RecordedByName
       FROM dbo.PanReadings pr
       INNER JOIN dbo.Saltpans s ON s.SaltpanId = pr.SaltpanId
       INNER JOIN dbo.Users u ON u.UserId = pr.RecordedBy
       WHERE ${whereSql}
       ORDER BY pr.ReadingDate DESC, pr.ReadingTime DESC
       OFFSET @Offset ROWS FETCH NEXT @Limit ROWS ONLY`,
      params
    );
    res.json(paginatedResponse(rowsRes.recordset, countRes.recordset[0].Total, page, limit));
  } catch (err) {
    next(err);
  }
}

async function createDensityReading(req, res, next) {
  try {
    const b = req.body;
    if (!hasSaltpanAccess(req.user, b.saltpanId)) {
      throw new ApiError(403, 'You do not have access to this saltpan');
    }

    const created = await withTransaction(async (tx, s) => {
      const threshRes = await new s.Request(tx)
        .query(`SELECT SettingKey, SettingValue FROM dbo.ReportSettings WHERE SettingKey IN ('DENSITY_MIN_BE', 'DENSITY_MAX_BE')`);
      const settingsMap = Object.fromEntries(threshRes.recordset.map((r) => [r.SettingKey, Number(r.SettingValue)]));
      const minBe = settingsMap.DENSITY_MIN_BE ?? 3.0;
      const maxBe = settingsMap.DENSITY_MAX_BE ?? 29.0;
      const densityVal = Number(b.densityBe);
      const isAbnormal = densityVal < minBe || densityVal > maxBe ? 1 : 0;

      const panRes = await new s.Request(tx)
        .input('SaltpanId', s.Int, b.saltpanId)
        .query(`SELECT PanNumber FROM dbo.Saltpans WHERE SaltpanId = @SaltpanId`);
      if (!panRes.recordset[0]) throw new ApiError(404, 'Saltpan not found');

      const dupDensity = await new s.Request(tx)
        .input('ReadingDate', s.Date, b.readingDate)
        .input('SaltpanId', s.Int, b.saltpanId)
        .input('SessionType', s.NVarChar(20), b.sessionType)
        .query(`
          SELECT TOP 1 ReadingId FROM dbo.PanReadings
          WHERE ReadingDate = @ReadingDate AND SaltpanId = @SaltpanId AND SessionType = @SessionType AND Status <> 'REJECTED'
        `);
      if (dupDensity.recordset[0]) {
        throw new ApiError(409, `Duplicate entry blocked: ${b.sessionType} density reading already exists for ${panRes.recordset[0].PanNumber} on ${b.readingDate}`);
      }

      // Ensure HH:MM:SS format for SQL TIME(0)
      const timeStr = b.readingTime.length === 5 ? `${b.readingTime}:00` : b.readingTime;

      const ins = await new s.Request(tx)
        .input('ReadingDate', s.Date, b.readingDate)
        .input('SaltpanId', s.Int, b.saltpanId)
        .input('ReadingTime', s.VarChar(10), timeStr)
        .input('SessionType', s.NVarChar(20), b.sessionType)
        .input('MorningDensityBe', s.Decimal(6, 2), b.morningDensityBe ?? (b.sessionType === 'MORNING' ? densityVal : null))
        .input('EveningDensityBe', s.Decimal(6, 2), b.eveningDensityBe ?? (b.sessionType === 'EVENING' ? densityVal : null))
        .input('DensityBe', s.Decimal(6, 2), densityVal)
        .input('WaterLevelCm', s.Decimal(10, 2), b.waterLevelCm)
        .input('TemperatureC', s.Decimal(5, 2), b.temperatureC ?? null)
        .input('WeatherCondition', s.NVarChar(60), b.weatherCondition || null)
        .input('IsAbnormal', s.Bit, isAbnormal)
        .input('RecordedBy', s.Int, req.user.userId)
        .input('Remarks', s.NVarChar(400), b.remarks || null)
        .input('Status', s.NVarChar(30), req.user.role === 'SUPERVISOR' ? 'SUBMITTED' : 'APPROVED')
        .query(`
          INSERT INTO dbo.PanReadings
            (ReadingDate, SaltpanId, ReadingTime, SessionType, MorningDensityBe, EveningDensityBe, DensityBe, WaterLevelCm, TemperatureC, WeatherCondition, IsAbnormal, RecordedBy, Remarks, Status)
          OUTPUT INSERTED.*
          VALUES
            (@ReadingDate, @SaltpanId, CAST(@ReadingTime AS TIME(0)), @SessionType, @MorningDensityBe, @EveningDensityBe, @DensityBe, @WaterLevelCm, @TemperatureC, @WeatherCondition, @IsAbnormal, @RecordedBy, @Remarks, @Status)
        `);

      await new s.Request(tx)
        .input('SaltpanId', s.Int, b.saltpanId)
        .input('WaterLevelCm', s.Decimal(10, 2), b.waterLevelCm)
        .query(`UPDATE dbo.Saltpans SET CurrentWaterLevelCm = @WaterLevelCm, UpdatedAt = SYSUTCDATETIME() WHERE SaltpanId = @SaltpanId`);

      if (isAbnormal) {
        await createNotification({
          transaction: tx,
          roleTarget: 'MANAGER',
          title: `Abnormal Brine Density (${panRes.recordset[0].PanNumber})`,
          message: `Recorded ${densityVal}°Bé on ${b.readingDate} (normal threshold: ${minBe}–${maxBe}°Bé).`,
          notificationType: 'ABNORMAL_DENSITY',
          relatedModule: 'PanReadings',
          relatedRecordId: ins.recordset[0].ReadingId,
        });
      }

      await logAudit({
        transaction: tx,
        userId: req.user.userId,
        username: req.user.username,
        action: 'CREATE',
        module: 'PanReadings',
        recordId: ins.recordset[0].ReadingId,
        newValue: ins.recordset[0],
        ipAddress: req.clientIp,
      });

      return ins.recordset[0];
    });

    res.status(201).json({ success: true, data: created });
  } catch (err) {
    next(err);
  }
}

async function listWeatherLogs(req, res, next) {
  try {
    const { page, limit, offset } = parsePagination(req.query);
    const conds = ['1=1'];
    const params = [
      { name: 'Offset', type: sql.Int, value: offset },
      { name: 'Limit', type: sql.Int, value: limit },
    ];
    if (req.query.startDate) {
      conds.push('w.LogDate >= @StartDate');
      params.push({ name: 'StartDate', type: sql.Date, value: req.query.startDate });
    }
    if (req.query.endDate) {
      conds.push('w.LogDate <= @EndDate');
      params.push({ name: 'EndDate', type: sql.Date, value: req.query.endDate });
    }
    const whereSql = conds.join(' AND ');
    const countRes = await executeQuery(`SELECT COUNT(*) AS Total FROM dbo.WeatherLogs w WHERE ${whereSql}`, params);
    const rowsRes = await executeQuery(
      `SELECT w.*, s.PanNumber, s.PanName, u.FullName AS RecordedByName
       FROM dbo.WeatherLogs w
       LEFT JOIN dbo.Saltpans s ON s.SaltpanId = w.SaltpanId
       INNER JOIN dbo.Users u ON u.UserId = w.RecordedBy
       WHERE ${whereSql}
       ORDER BY w.LogDate DESC, w.WeatherLogId DESC
       OFFSET @Offset ROWS FETCH NEXT @Limit ROWS ONLY`,
      params
    );
    res.json(paginatedResponse(rowsRes.recordset, countRes.recordset[0].Total, page, limit));
  } catch (err) {
    next(err);
  }
}

async function createWeatherLog(req, res, next) {
  try {
    const b = req.body;
    const created = await withTransaction(async (tx, s) => {
      const dupWeather = await new s.Request(tx)
        .input('LogDate', s.Date, b.logDate)
        .input('SaltpanId', s.Int, b.saltpanId || 0)
        .query(`SELECT TOP 1 WeatherLogId FROM dbo.WeatherLogs WHERE LogDate = @LogDate AND ISNULL(SaltpanId, 0) = @SaltpanId`);
      if (dupWeather.recordset[0]) {
        throw new ApiError(409, `Duplicate entry blocked: Weather log already exists for ${b.logDate}`);
      }

      const ins = await new s.Request(tx)
        .input('LogDate', s.Date, b.logDate)
        .input('SaltpanId', s.Int, b.saltpanId || null)
        .input('RainfallMm', s.Decimal(8, 2), b.rainfallMm)
        .input('TemperatureMinC', s.Decimal(5, 2), b.temperatureMinC ?? null)
        .input('TemperatureMaxC', s.Decimal(5, 2), b.temperatureMaxC ?? null)
        .input('HumidityPct', s.Decimal(5, 2), b.humidityPct ?? null)
        .input('WindSpeedKmh', s.Decimal(6, 2), b.windSpeedKmh ?? null)
        .input('WeatherCondition', s.NVarChar(60), b.weatherCondition)
        .input('Remarks', s.NVarChar(400), b.remarks || null)
        .input('RecordedBy', s.Int, req.user.userId)
        .query(`
          INSERT INTO dbo.WeatherLogs
            (LogDate, SaltpanId, RainfallMm, TemperatureMinC, TemperatureMaxC, HumidityPct, WindSpeedKmh, WeatherCondition, Remarks, RecordedBy)
          OUTPUT INSERTED.*
          VALUES
            (@LogDate, @SaltpanId, @RainfallMm, @TemperatureMinC, @TemperatureMaxC, @HumidityPct, @WindSpeedKmh, @WeatherCondition, @Remarks, @RecordedBy)
        `);
      await logAudit({ transaction: tx, userId: req.user.userId, username: req.user.username, action: 'CREATE', module: 'WeatherLogs', recordId: ins.recordset[0].WeatherLogId, newValue: ins.recordset[0], ipAddress: req.clientIp });
      return ins.recordset[0];
    });
    res.status(201).json({ success: true, data: created });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  listDensityReadings,
  createDensityReading,
  listWeatherLogs,
  createWeatherLog,
};
