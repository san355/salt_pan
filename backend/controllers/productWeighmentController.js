const crypto = require('crypto');
const { executeQuery, withTransaction, sql } = require('../config/db');
const ApiError = require('../utils/apiError');
const { logAudit } = require('../utils/auditLogger');
const { applyStockMovement } = require('../services/stockService');

const round2 = (n) => Number(Number(n || 0).toFixed(2));
const round3 = (n) => Number(Number(n || 0).toFixed(3));

function getTxTypeForCategory(category) {
  return String(category || '').toUpperCase() === 'GYPSUM' ? 'GYPSUM_COLLECTION' : 'PRODUCTION_RECEIPT';
}

async function generateNextWeighmentSlip(tx, s, entryDate) {
  const year = new Date(entryDate || Date.now()).getFullYear();
  const prefix = `WT-${year}-`;
  const r = await new s.Request(tx)
    .input('Prefix', s.NVarChar(40), `${prefix}%`)
    .query(`SELECT SlipNumber FROM dbo.ProductWeighments WHERE SlipNumber LIKE @Prefix`);

  let maxSeq = 0;
  const re = /^WT-\d{4}-(\d+)$/;
  for (const row of r.recordset) {
    const m = String(row.SlipNumber || '').match(re);
    if (m) {
      const seq = parseInt(m[1], 10);
      if (seq > maxSeq) maxSeq = seq;
    }
  }
  return `${prefix}${String(maxSeq + 1).padStart(4, '0')}`;
}

async function listProductWeighments(req, res, next) {
  try {
    const conds = ['pw.IsCancelled = 0'];
    const params = [];

    if (req.query.startDate) {
      conds.push('pw.EntryDate >= @StartDate');
      params.push({ name: 'StartDate', type: sql.Date, value: req.query.startDate });
    }
    if (req.query.endDate) {
      conds.push('pw.EntryDate <= @EndDate');
      params.push({ name: 'EndDate', type: sql.Date, value: req.query.endDate });
    }
    if (req.query.siteId) {
      conds.push('pw.SiteId = @SiteId');
      params.push({ name: 'SiteId', type: sql.Int, value: parseInt(req.query.siteId, 10) });
    }
    if (req.query.plotId) {
      conds.push('pw.PlotId = @PlotId');
      params.push({ name: 'PlotId', type: sql.Int, value: parseInt(req.query.plotId, 10) });
    }
    if (req.query.saltpanId) {
      conds.push('pw.SaltpanId = @SaltpanId');
      params.push({ name: 'SaltpanId', type: sql.Int, value: parseInt(req.query.saltpanId, 10) });
    }
    if (req.query.productId) {
      conds.push('pw.ProductId = @ProductId');
      params.push({ name: 'ProductId', type: sql.Int, value: parseInt(req.query.productId, 10) });
    }

    const whereSql = conds.join(' AND ');
    const [entriesRes, dateRes, siteRes, plotRes, panRes, sumRes] = await Promise.all([
      executeQuery(
        `SELECT pw.*, cu.FullName AS CreatedByName, uu.FullName AS UpdatedByName
         FROM dbo.ProductWeighments pw
         INNER JOIN dbo.Users cu ON cu.UserId = pw.CreatedBy
         LEFT JOIN dbo.Users uu ON uu.UserId = pw.UpdatedBy
         WHERE ${whereSql}
         ORDER BY pw.WeighedAt DESC, pw.WeighmentId DESC`,
        params
      ),
      executeQuery(
        `SELECT pw.EntryDate,
                COUNT(*) AS EntryCount,
                SUM(pw.WeightKg) AS TotalWeightKg,
                SUM(pw.WeightMT) AS TotalWeightMT,
                SUM(pw.TotalCost) AS TotalCost
         FROM dbo.ProductWeighments pw
         WHERE ${whereSql}
         GROUP BY pw.EntryDate
         ORDER BY pw.EntryDate DESC`,
        params
      ),
      executeQuery(
        `SELECT pw.SiteName,
                COUNT(*) AS EntryCount,
                SUM(pw.WeightKg) AS TotalWeightKg,
                SUM(pw.WeightMT) AS TotalWeightMT,
                SUM(pw.TotalCost) AS TotalCost
         FROM dbo.ProductWeighments pw
         WHERE ${whereSql}
         GROUP BY pw.SiteName
         ORDER BY TotalWeightMT DESC`,
        params
      ),
      executeQuery(
        `SELECT pw.AreaPlotLabel,
                COUNT(*) AS EntryCount,
                SUM(pw.WeightKg) AS TotalWeightKg,
                SUM(pw.WeightMT) AS TotalWeightMT,
                SUM(pw.TotalCost) AS TotalCost
         FROM dbo.ProductWeighments pw
         WHERE ${whereSql}
         GROUP BY pw.AreaPlotLabel
         ORDER BY TotalWeightMT DESC`,
        params
      ),
      executeQuery(
        `SELECT pw.PanNumber, pw.ProductName,
                COUNT(*) AS EntryCount,
                SUM(pw.WeightKg) AS TotalWeightKg,
                SUM(pw.WeightMT) AS TotalWeightMT,
                SUM(pw.TotalCost) AS TotalCost
         FROM dbo.ProductWeighments pw
         WHERE ${whereSql}
         GROUP BY pw.PanNumber, pw.ProductName
         ORDER BY TotalWeightMT DESC`,
        params
      ),
      executeQuery(
        `SELECT COUNT(*) AS TotalEntries,
                ISNULL(SUM(pw.WeightKg), 0) AS TotalWeightKg,
                ISNULL(SUM(pw.WeightMT), 0) AS TotalWeightMT,
                ISNULL(SUM(pw.TotalCost), 0) AS TotalCost
         FROM dbo.ProductWeighments pw
         WHERE ${whereSql}`,
        params
      ),
    ]);

    res.json({
      success: true,
      data: {
        entries: entriesRes.recordset,
        dateWise: dateRes.recordset,
        siteWise: siteRes.recordset,
        plotWise: plotRes.recordset,
        panWise: panRes.recordset,
        summary: sumRes.recordset[0] || { TotalEntries: 0, TotalWeightKg: 0, TotalWeightMT: 0, TotalCost: 0 },
      },
    });
  } catch (err) {
    next(err);
  }
}

async function createProductWeighment(req, res, next) {
  try {
    const b = req.body;
    const rawLine = String(b.rawSerialLine || '').trim();
    const weightKg = round3(b.weightKg);

    // Ensure the scale reading matches numeric weight from the real hardware packet
    const packetNumMatch = rawLine.match(/(\d+(?:\.\d+)?)/);
    if (!packetNumMatch) {
      throw new ApiError(400, 'Invalid weighing machine serial reading: no numeric KG value detected');
    }
    const parsedFromPacket = round3(packetNumMatch[1]);
    if (Math.abs(parsedFromPacket - weightKg) > 0.01) {
      throw new ApiError(400, 'Scale weight (KG) must match actual weighing machine packet reading');
    }

    const weightMT = round3(weightKg / 1000);
    if (weightMT <= 0) {
      throw new ApiError(400, 'Converted Weight (MT) must be greater than 0');
    }
    const ratePerMT = round2(b.ratePerMT);
    const totalCost = round2(weightMT * ratePerMT);
    const entryDate = b.entryDate || new Date().toISOString().slice(0, 10);
    const weighedAt = b.weighedAt ? new Date(b.weighedAt) : new Date();
    const readingHash = crypto
      .createHash('sha256')
      .update(`${rawLine}|${weightKg}|${b.saltpanId}|${b.productId}|${weighedAt.toISOString().slice(0, 16)}`)
      .digest('hex')
      .slice(0, 48);

    const created = await withTransaction(async (tx, s) => {
      const dupRes = await new s.Request(tx)
        .input('ReadingHash', s.NVarChar(100), readingHash)
        .query(`
          SELECT TOP 1 WeighmentId, SlipNumber FROM dbo.ProductWeighments
          WHERE IsCancelled = 0 AND ReadingHash = @ReadingHash
        `);
      if (dupRes.recordset[0]) {
        throw new ApiError(
          409,
          `Duplicate weighing entry blocked (matches ${dupRes.recordset[0].SlipNumber})`
        );
      }

      const [panRes, prodRes] = await Promise.all([
        new s.Request(tx).input('SaltpanId', s.Int, b.saltpanId).query(`SELECT SaltpanId, PanNumber FROM dbo.Saltpans WHERE SaltpanId = @SaltpanId`),
        new s.Request(tx).input('ProductId', s.Int, b.productId).query(`SELECT ProductId, ProductName, Category FROM dbo.Products WHERE ProductId = @ProductId AND IsActive = 1`),
      ]);
      const pan = panRes.recordset[0];
      const product = prodRes.recordset[0];
      if (!pan) throw new ApiError(404, 'Selected pan not found');
      if (!product) throw new ApiError(404, 'Selected product not found');

      const periodKey = String(product.Category || '').toUpperCase() === 'GYPSUM'
        ? 'GYPSUM_TAKEN_PERIOD_DAYS'
        : 'SALT_HARVESTING_PERIOD_DAYS';
      const periodRes = await new s.Request(tx)
        .input('Key', s.NVarChar(100), periodKey)
        .query(`SELECT TOP 1 SettingValue FROM dbo.ReportSettings WHERE SettingKey = @Key`);
      const periodDays = Math.max(1, parseInt(periodRes.recordset[0]?.SettingValue || (periodKey === 'GYPSUM_TAKEN_PERIOD_DAYS' ? '30' : '15'), 10) || 15);
      const nextHarvObj = new Date(`${entryDate}T00:00:00Z`);
      nextHarvObj.setUTCDate(nextHarvObj.getUTCDate() + periodDays);
      const nextHarvestDate = nextHarvObj.toISOString().slice(0, 10);

      const slipNumber = await generateNextWeighmentSlip(tx, s, entryDate);
      const ins = await new s.Request(tx)
        .input('SlipNumber', s.NVarChar(40), slipNumber)
        .input('WeighedAt', s.DateTime2(3), weighedAt)
        .input('EntryDate', s.Date, entryDate)
        .input('SiteId', s.Int, b.siteId || null)
        .input('SiteName', s.NVarChar(150), (b.siteName || b.areaPlotLabel || '-').trim())
        .input('PlotId', s.Int, b.plotId || null)
        .input('AreaPlotLabel', s.NVarChar(150), b.areaPlotLabel.trim())
        .input('SaltpanId', s.Int, pan.SaltpanId)
        .input('PanNumber', s.NVarChar(40), pan.PanNumber)
        .input('ProductId', s.Int, product.ProductId)
        .input('ProductName', s.NVarChar(120), product.ProductName)
        .input('ComPort', s.NVarChar(30), b.comPort || 'COM7')
        .input('BaudRate', s.Int, b.baudRate || 9600)
        .input('RawSerialLine', s.NVarChar(200), rawLine)
        .input('WeightKg', s.Decimal(14, 3), weightKg)
        .input('WeightMT', s.Decimal(14, 3), weightMT)
        .input('RatePerMT', s.Decimal(12, 2), ratePerMT)
        .input('TotalCost', s.Decimal(16, 2), totalCost)
        .input('CaptureSource', s.NVarChar(30), 'SERIAL_SCALE')
        .input('ReadingHash', s.NVarChar(100), readingHash)
        .input('Remarks', s.NVarChar(400), b.remarks || null)
        .input('NextHarvestDate', s.Date, nextHarvestDate)
        .input('CreatedBy', s.Int, req.user.userId)
        .query(`
          INSERT INTO dbo.ProductWeighments
            (SlipNumber, WeighedAt, EntryDate, SiteId, SiteName, PlotId, AreaPlotLabel,
             SaltpanId, PanNumber, ProductId, ProductName, ComPort, BaudRate, RawSerialLine,
             WeightKg, WeightMT, RatePerMT, TotalCost, CaptureSource, ReadingHash, Remarks, NextHarvestDate, CreatedBy)
          OUTPUT INSERTED.*
          VALUES
            (@SlipNumber, @WeighedAt, @EntryDate, @SiteId, @SiteName, @PlotId, @AreaPlotLabel,
             @SaltpanId, @PanNumber, @ProductId, @ProductName, @ComPort, @BaudRate, @RawSerialLine,
             @WeightKg, @WeightMT, @RatePerMT, @TotalCost, @CaptureSource, @ReadingHash, @Remarks, @NextHarvestDate, @CreatedBy)
        `);
      const row = ins.recordset[0];

      await new s.Request(tx)
        .input('ProductId', s.Int, product.ProductId)
        .input('TakenDate', s.Date, entryDate)
        .input('NextHarvestDate', s.Date, nextHarvestDate)
        .query(`UPDATE dbo.StockRegister SET TakenDate = @TakenDate, NextHarvestDate = @NextHarvestDate WHERE ProductId = @ProductId AND SaltpanId IS NULL`);

      // Update Stock & StockTransactions for both Pan-wise and Central product registers
      const txType = getTxTypeForCategory(product.Category);
      await applyStockMovement({
        transaction: tx,
        productId: product.ProductId,
        saltpanId: pan.SaltpanId,
        transactionType: txType,
        quantityMT: weightMT,
        referenceType: 'ProductWeighments',
        referenceId: row.WeighmentId,
        reason: `Weighment ${slipNumber} (${pan.PanNumber})`,
        userId: req.user.userId,
        approvedBy: req.user.userId,
      });
      await applyStockMovement({
        transaction: tx,
        productId: product.ProductId,
        saltpanId: null,
        transactionType: txType,
        quantityMT: weightMT,
        referenceType: 'ProductWeighments',
        referenceId: row.WeighmentId,
        reason: `Weighment ${slipNumber} — ${b.siteName.trim()} / ${pan.PanNumber}`,
        userId: req.user.userId,
        approvedBy: req.user.userId,
      });

      await logAudit({
        transaction: tx,
        userId: req.user.userId,
        username: req.user.username,
        action: 'CREATE',
        module: 'ProductWeighments',
        recordId: row.WeighmentId,
        newValue: row,
        ipAddress: req.clientIp,
      });

      return row;
    });

    res.status(201).json({ success: true, data: created });
  } catch (err) {
    next(err);
  }
}

async function updateProductWeighment(req, res, next) {
  try {
    const id = parseInt(req.params.id, 10);
    const b = req.body;
    const newKg = round3(b.weightKg);
    const newMT = round3(newKg / 1000);
    if (newMT <= 0) throw new ApiError(400, 'Converted Weight (MT) must be greater than 0');
    const newRate = round2(b.ratePerMT);
    const newCost = round2(newMT * newRate);

    const updated = await withTransaction(async (tx, s) => {
      const oldRes = await new s.Request(tx)
        .input('Id', s.Int, id)
        .query(`SELECT * FROM dbo.ProductWeighments WITH (UPDLOCK) WHERE WeighmentId = @Id AND IsCancelled = 0`);
      const prev = oldRes.recordset[0];
      if (!prev) throw new ApiError(404, 'Weighment entry not found');

      const [panRes, prodRes] = await Promise.all([
        new s.Request(tx).input('SaltpanId', s.Int, b.saltpanId).query(`SELECT SaltpanId, PanNumber FROM dbo.Saltpans WHERE SaltpanId = @SaltpanId`),
        new s.Request(tx).input('ProductId', s.Int, b.productId).query(`SELECT ProductId, ProductName, Category FROM dbo.Products WHERE ProductId = @ProductId`),
      ]);
      const pan = panRes.recordset[0];
      const product = prodRes.recordset[0];
      if (!pan || !product) throw new ApiError(404, 'Pan or Product not found');

      // Reconcile stock if Product, Pan, or WeightMT changed
      const oldMT = round3(prev.WeightMT);
      if (Number(prev.ProductId) === Number(product.ProductId) && Number(prev.SaltpanId) === Number(pan.SaltpanId)) {
        const delta = round3(newMT - oldMT);
        if (Math.abs(delta) > 0) {
          const txType = delta > 0 ? 'ADJUSTMENT_IN' : 'ADJUSTMENT_OUT';
          const absDelta = Math.abs(delta);
          await applyStockMovement({
            transaction: tx,
            productId: product.ProductId,
            saltpanId: pan.SaltpanId,
            transactionType: txType,
            quantityMT: absDelta,
            referenceType: 'ProductWeighmentsEdit',
            referenceId: id,
            reason: `Edit ${prev.SlipNumber}: ${b.editReason}`,
            userId: req.user.userId,
            approvedBy: req.user.userId,
          });
          await applyStockMovement({
            transaction: tx,
            productId: product.ProductId,
            saltpanId: null,
            transactionType: txType,
            quantityMT: absDelta,
            referenceType: 'ProductWeighmentsEdit',
            referenceId: id,
            reason: `Edit ${prev.SlipNumber}: ${b.editReason}`,
            userId: req.user.userId,
            approvedBy: req.user.userId,
          });
        }
      } else {
        // Reverse old, apply new
        await applyStockMovement({
          transaction: tx,
          productId: prev.ProductId,
          saltpanId: prev.SaltpanId,
          transactionType: 'ADJUSTMENT_OUT',
          quantityMT: oldMT,
          referenceType: 'ProductWeighmentsEdit',
          referenceId: id,
          reason: `Reassign reverse ${prev.SlipNumber}: ${b.editReason}`,
          userId: req.user.userId,
          approvedBy: req.user.userId,
        });
        await applyStockMovement({
          transaction: tx,
          productId: prev.ProductId,
          saltpanId: null,
          transactionType: 'ADJUSTMENT_OUT',
          quantityMT: oldMT,
          referenceType: 'ProductWeighmentsEdit',
          referenceId: id,
          reason: `Reassign reverse ${prev.SlipNumber}: ${b.editReason}`,
          userId: req.user.userId,
          approvedBy: req.user.userId,
        });
        const txType = getTxTypeForCategory(product.Category);
        await applyStockMovement({
          transaction: tx,
          productId: product.ProductId,
          saltpanId: pan.SaltpanId,
          transactionType: txType,
          quantityMT: newMT,
          referenceType: 'ProductWeighmentsEdit',
          referenceId: id,
          reason: `Reassign apply ${prev.SlipNumber}: ${b.editReason}`,
          userId: req.user.userId,
          approvedBy: req.user.userId,
        });
        await applyStockMovement({
          transaction: tx,
          productId: product.ProductId,
          saltpanId: null,
          transactionType: txType,
          quantityMT: newMT,
          referenceType: 'ProductWeighmentsEdit',
          referenceId: id,
          reason: `Reassign apply ${prev.SlipNumber}: ${b.editReason}`,
          userId: req.user.userId,
          approvedBy: req.user.userId,
        });
      }

      const upd = await new s.Request(tx)
        .input('Id', s.Int, id)
        .input('SiteId', s.Int, b.siteId || null)
        .input('SiteName', s.NVarChar(150), (b.siteName || b.areaPlotLabel || '-').trim())
        .input('PlotId', s.Int, b.plotId || null)
        .input('AreaPlotLabel', s.NVarChar(150), b.areaPlotLabel.trim())
        .input('SaltpanId', s.Int, pan.SaltpanId)
        .input('PanNumber', s.NVarChar(40), pan.PanNumber)
        .input('ProductId', s.Int, product.ProductId)
        .input('ProductName', s.NVarChar(120), product.ProductName)
        .input('WeightKg', s.Decimal(14, 3), newKg)
        .input('WeightMT', s.Decimal(14, 3), newMT)
        .input('RatePerMT', s.Decimal(12, 2), newRate)
        .input('TotalCost', s.Decimal(16, 2), newCost)
        .input('Remarks', s.NVarChar(400), b.remarks || null)
        .input('UpdatedBy', s.Int, req.user.userId)
        .query(`
          UPDATE dbo.ProductWeighments
          SET SiteId = @SiteId, SiteName = @SiteName, PlotId = @PlotId, AreaPlotLabel = @AreaPlotLabel,
              SaltpanId = @SaltpanId, PanNumber = @PanNumber, ProductId = @ProductId, ProductName = @ProductName,
              WeightKg = @WeightKg, WeightMT = @WeightMT, RatePerMT = @RatePerMT, TotalCost = @TotalCost,
              Remarks = @Remarks, UpdatedBy = @UpdatedBy, UpdatedAt = SYSUTCDATETIME()
          OUTPUT INSERTED.*
          WHERE WeighmentId = @Id
        `);

      await logAudit({
        transaction: tx,
        userId: req.user.userId,
        username: req.user.username,
        action: 'UPDATE',
        module: 'ProductWeighments',
        recordId: id,
        previousValue: prev,
        newValue: upd.recordset[0],
        changeReason: b.editReason,
        ipAddress: req.clientIp,
      });

      return upd.recordset[0];
    });

    res.json({ success: true, data: updated, message: 'Weighment updated with stock adjustment & audit log' });
  } catch (err) {
    next(err);
  }
}

async function updateProductPricing(req, res, next) {
  try {
    const id = parseInt(req.params.id, 10);
    const { standardRatePerMT, gstRatePct } = req.body;
    const updated = await withTransaction(async (tx, s) => {
      const oldRes = await new s.Request(tx).input('Id', s.Int, id).query(`SELECT * FROM dbo.Products WHERE ProductId = @Id`);
      if (!oldRes.recordset[0]) throw new ApiError(404, 'Product not found');

      const r = await new s.Request(tx)
        .input('Id', s.Int, id)
        .input('Rate', s.Decimal(12, 2), round2(standardRatePerMT))
        .input('Gst', s.Decimal(5, 2), round2(gstRatePct))
        .query(`
          UPDATE dbo.Products
          SET StandardRatePerMT = @Rate, GstRatePct = @Gst, UpdatedAt = SYSUTCDATETIME()
          OUTPUT INSERTED.*
          WHERE ProductId = @Id
        `);

      await logAudit({
        transaction: tx,
        userId: req.user.userId,
        username: req.user.username,
        action: 'UPDATE',
        module: 'Products',
        recordId: id,
        previousValue: oldRes.recordset[0],
        newValue: r.recordset[0],
        ipAddress: req.clientIp,
      });
      return r.recordset[0];
    });
    res.json({ success: true, data: updated });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  listProductWeighments,
  createProductWeighment,
  updateProductWeighment,
  updateProductPricing,
};
