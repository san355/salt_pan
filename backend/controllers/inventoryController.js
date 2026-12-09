const { executeQuery, withTransaction, sql } = require('../config/db');
const ApiError = require('../utils/apiError');
const { logAudit } = require('../utils/auditLogger');
const { applyStockMovement } = require('../services/stockService');
const { parsePagination, paginatedResponse } = require('../utils/queryPagination');

async function getStock(req, res, next) {
  try {
    const scopeType = req.query.scope === 'pan' ? 'sr.SaltpanId IS NOT NULL' : 'sr.SaltpanId IS NULL';
    const r = await executeQuery(`
      SELECT sr.*, p.ProductCode, p.ProductName, p.Category, p.Unit, p.ReorderLevelMT,
             s.PanNumber, s.PanName,
             CASE WHEN sr.ClosingStockMT <= p.ReorderLevelMT AND sr.SaltpanId IS NULL THEN 1 ELSE 0 END AS IsLowStock
      FROM dbo.StockRegister sr
      INNER JOIN dbo.Products p ON p.ProductId = sr.ProductId
      LEFT JOIN dbo.Saltpans s ON s.SaltpanId = sr.SaltpanId
      WHERE p.IsActive = 1 AND ${scopeType}
      ORDER BY p.ProductId, s.PanNumber
    `);
    res.json({ success: true, data: r.recordset });
  } catch (err) {
    next(err);
  }
}

async function listStockTransactions(req, res, next) {
  try {
    const { page, limit, offset } = parsePagination(req.query);
    const conds = ['1=1'];
    const params = [
      { name: 'Offset', type: sql.Int, value: offset },
      { name: 'Limit', type: sql.Int, value: limit },
    ];
    if (req.query.productId) {
      conds.push('st.ProductId = @ProductId');
      params.push({ name: 'ProductId', type: sql.Int, value: parseInt(req.query.productId, 10) });
    }
    if (req.query.transactionType) {
      conds.push('st.TransactionType = @TransactionType');
      params.push({ name: 'TransactionType', type: sql.NVarChar(30), value: req.query.transactionType });
    }
    const whereSql = conds.join(' AND ');
    const countRes = await executeQuery(`SELECT COUNT(*) AS Total FROM dbo.StockTransactions st WHERE ${whereSql}`, params);
    const rowsRes = await executeQuery(
      `SELECT st.*, p.ProductCode, p.ProductName, p.Unit, s.PanNumber, u.FullName AS CreatedByName
       FROM dbo.StockTransactions st
       INNER JOIN dbo.Products p ON p.ProductId = st.ProductId
       LEFT JOIN dbo.Saltpans s ON s.SaltpanId = st.SaltpanId
       INNER JOIN dbo.Users u ON u.UserId = st.CreatedBy
       WHERE ${whereSql}
       ORDER BY st.TransactionDate DESC, st.TransactionId DESC
       OFFSET @Offset ROWS FETCH NEXT @Limit ROWS ONLY`,
      params
    );
    res.json(paginatedResponse(rowsRes.recordset, countRes.recordset[0].Total, page, limit));
  } catch (err) {
    next(err);
  }
}

async function adjustStock(req, res, next) {
  try {
    const b = req.body;
    const result = await withTransaction(async (tx) => {
      const move = await applyStockMovement({
        transaction: tx,
        productId: b.productId,
        saltpanId: b.saltpanId || null,
        transactionType: b.adjustmentType,
        quantityMT: b.quantityMT,
        referenceType: 'MANUAL_ADJUSTMENT',
        reason: b.reason,
        idempotencyKey: b.idempotencyKey || null,
        userId: req.user.userId,
        approvedBy: req.user.userId,
      });

      await logAudit({
        transaction: tx,
        userId: req.user.userId,
        username: req.user.username,
        action: 'STOCK_ADJUSTMENT',
        module: 'StockRegister',
        recordId: b.productId,
        previousValue: { closingMT: move.balanceBefore },
        newValue: { closingMT: move.balanceAfter, type: b.adjustmentType, quantityMT: b.quantityMT },
        changeReason: b.reason,
        ipAddress: req.clientIp,
      });

      return move;
    });
    res.status(201).json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
}

async function listDispatches(req, res, next) {
  try {
    const { page, limit, offset } = parsePagination(req.query);
    const conds = ['1=1'];
    const params = [
      { name: 'Offset', type: sql.Int, value: offset },
      { name: 'Limit', type: sql.Int, value: limit },
    ];
    if (req.query.productId) {
      conds.push('d.ProductId = @ProductId');
      params.push({ name: 'ProductId', type: sql.Int, value: parseInt(req.query.productId, 10) });
    }
    if (req.query.customerId) {
      conds.push('d.CustomerId = @CustomerId');
      params.push({ name: 'CustomerId', type: sql.Int, value: parseInt(req.query.customerId, 10) });
    }
    if (req.query.startDate) {
      conds.push('d.DispatchDate >= @StartDate');
      params.push({ name: 'StartDate', type: sql.Date, value: req.query.startDate });
    }
    if (req.query.endDate) {
      conds.push('d.DispatchDate <= @EndDate');
      params.push({ name: 'EndDate', type: sql.Date, value: req.query.endDate });
    }
    if (req.query.search) {
      conds.push('(d.DispatchNumber LIKE @Search OR d.VehicleNumber LIKE @Search OR c.CustomerName LIKE @Search)');
      params.push({ name: 'Search', type: sql.NVarChar(150), value: `%${req.query.search.trim()}%` });
    }

    const whereSql = conds.join(' AND ');
    const countRes = await executeQuery(
      `SELECT COUNT(*) AS Total FROM dbo.DispatchRegister d INNER JOIN dbo.Customers c ON c.CustomerId = d.CustomerId WHERE ${whereSql}`,
      params
    );
    const rowsRes = await executeQuery(
      `SELECT d.*, p.ProductCode, p.ProductName, p.Unit, c.CustomerCode, c.CustomerName, c.Location AS CustomerLocation,
              s.PanNumber, u.FullName AS CreatedByName
       FROM dbo.DispatchRegister d
       INNER JOIN dbo.Products p ON p.ProductId = d.ProductId
       INNER JOIN dbo.Customers c ON c.CustomerId = d.CustomerId
       LEFT JOIN dbo.Saltpans s ON s.SaltpanId = d.SaltpanId
       INNER JOIN dbo.Users u ON u.UserId = d.CreatedBy
       WHERE ${whereSql}
       ORDER BY d.DispatchDate DESC, d.DispatchId DESC
       OFFSET @Offset ROWS FETCH NEXT @Limit ROWS ONLY`,
      params
    );
    res.json(paginatedResponse(rowsRes.recordset, countRes.recordset[0].Total, page, limit));
  } catch (err) {
    next(err);
  }
}

async function createDispatch(req, res, next) {
  try {
    const b = req.body;
    const totalAmount = Number((Number(b.quantityMT) * Number(b.ratePerMT)).toFixed(2));

    const created = await withTransaction(async (tx, s) => {
      if (b.idempotencyKey) {
        const dup = await new s.Request(tx)
          .input('Key', s.NVarChar(80), b.idempotencyKey)
          .query(`SELECT * FROM dbo.DispatchRegister WHERE IdempotencyKey = @Key`);
        if (dup.recordset[0]) return dup.recordset[0];
      }

      const seqRes = await new s.Request(tx).query(`SELECT ISNULL(MAX(DispatchId), 0) + 1 AS NextId FROM dbo.DispatchRegister`);
      const nextNum = String(seqRes.recordset[0].NextId).padStart(4, '0');
      const year = new Date(b.dispatchDate).getFullYear();
      const dispatchNumber = `DSP-${year}-${nextNum}`;

      const ins = await new s.Request(tx)
        .input('DispatchNumber', s.NVarChar(40), dispatchNumber)
        .input('DispatchDate', s.Date, b.dispatchDate)
        .input('ProductId', s.Int, b.productId)
        .input('SaltpanId', s.Int, b.saltpanId || null)
        .input('CustomerId', s.Int, b.customerId)
        .input('VehicleId', s.Int, b.vehicleId || null)
        .input('VehicleNumber', s.NVarChar(30), b.vehicleNumber)
        .input('DriverName', s.NVarChar(100), b.driverName || null)
        .input('DriverPhone', s.NVarChar(25), b.driverPhone || null)
        .input('WeighmentSlipNo', s.NVarChar(50), b.weighmentSlipNo || null)
        .input('GrossWeightMT', s.Decimal(12, 3), b.grossWeightMT ?? null)
        .input('TareWeightMT', s.Decimal(12, 3), b.tareWeightMT ?? null)
        .input('QuantityMT', s.Decimal(14, 3), b.quantityMT)
        .input('RatePerMT', s.Decimal(12, 2), b.ratePerMT)
        .input('TotalAmount', s.Decimal(16, 2), totalAmount)
        .input('DeliveryStatus', s.NVarChar(20), b.deliveryStatus)
        .input('Remarks', s.NVarChar(400), b.remarks || null)
        .input('CreatedBy', s.Int, req.user.userId)
        .input('ApprovedBy', s.Int, req.user.userId)
        .input('IdempotencyKey', s.NVarChar(80), b.idempotencyKey || null)
        .query(`
          INSERT INTO dbo.DispatchRegister
            (DispatchNumber, DispatchDate, ProductId, SaltpanId, CustomerId, VehicleId, VehicleNumber, DriverName, DriverPhone,
             WeighmentSlipNo, GrossWeightMT, TareWeightMT, QuantityMT, RatePerMT, TotalAmount, DeliveryStatus, Remarks, CreatedBy, ApprovedBy, IdempotencyKey)
          OUTPUT INSERTED.*
          VALUES
            (@DispatchNumber, @DispatchDate, @ProductId, @SaltpanId, @CustomerId, @VehicleId, @VehicleNumber, @DriverName, @DriverPhone,
             @WeighmentSlipNo, @GrossWeightMT, @TareWeightMT, @QuantityMT, @RatePerMT, @TotalAmount, @DeliveryStatus, @Remarks, @CreatedBy, @ApprovedBy, @IdempotencyKey)
        `);
      const dispatch = ins.recordset[0];

      // Deduct stock atomically
      await applyStockMovement({
        transaction: tx,
        productId: b.productId,
        saltpanId: b.saltpanId || null,
        transactionType: 'DISPATCH',
        quantityMT: b.quantityMT,
        referenceType: 'DispatchRegister',
        referenceId: dispatch.DispatchId,
        reason: `Dispatch ${dispatchNumber} (${b.vehicleNumber})`,
        userId: req.user.userId,
        approvedBy: req.user.userId,
      });

      await logAudit({
        transaction: tx,
        userId: req.user.userId,
        username: req.user.username,
        action: 'CREATE',
        module: 'DispatchRegister',
        recordId: dispatch.DispatchId,
        newValue: dispatch,
        ipAddress: req.clientIp,
      });

      return dispatch;
    });

    res.status(201).json({ success: true, data: created });
  } catch (err) {
    next(err);
  }
}

async function updateDispatchStatus(req, res, next) {
  try {
    const id = parseInt(req.params.id, 10);
    const { deliveryStatus } = req.body;
    const allowed = ['PENDING', 'DISPATCHED', 'IN_TRANSIT', 'DELIVERED', 'CANCELLED'];
    if (!allowed.includes(deliveryStatus)) {
      throw new ApiError(400, 'Invalid delivery status');
    }

    const updated = await withTransaction(async (tx, s) => {
      const oldRes = await new s.Request(tx).input('Id', s.Int, id).query(`SELECT * FROM dbo.DispatchRegister WHERE DispatchId = @Id`);
      const prev = oldRes.recordset[0];
      if (!prev) throw new ApiError(404, 'Dispatch record not found');
      if (prev.DeliveryStatus === 'CANCELLED') throw new ApiError(400, 'Cancelled dispatch cannot be modified');

      const upd = await new s.Request(tx)
        .input('Id', s.Int, id)
        .input('DeliveryStatus', s.NVarChar(20), deliveryStatus)
        .query(`UPDATE dbo.DispatchRegister SET DeliveryStatus = @DeliveryStatus, UpdatedAt = SYSUTCDATETIME() OUTPUT INSERTED.* WHERE DispatchId = @Id`);

      // If cancelling an active dispatch, return stock via ADJUSTMENT_IN
      if (deliveryStatus === 'CANCELLED') {
        await applyStockMovement({
          transaction: tx,
          productId: prev.ProductId,
          saltpanId: prev.SaltpanId,
          transactionType: 'ADJUSTMENT_IN',
          quantityMT: prev.QuantityMT,
          referenceType: 'DispatchCancel',
          referenceId: prev.DispatchId,
          reason: `Dispatch ${prev.DispatchNumber} cancelled — stock restored`,
          userId: req.user.userId,
          approvedBy: req.user.userId,
        });
      }

      await logAudit({
        transaction: tx,
        userId: req.user.userId,
        username: req.user.username,
        action: 'STATUS_UPDATE',
        module: 'DispatchRegister',
        recordId: id,
        previousValue: { DeliveryStatus: prev.DeliveryStatus },
        newValue: { DeliveryStatus: deliveryStatus },
        ipAddress: req.clientIp,
      });

      return upd.recordset[0];
    });

    res.json({ success: true, data: updated });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  getStock,
  listStockTransactions,
  adjustStock,
  listDispatches,
  createDispatch,
  updateDispatchStatus,
};
