const { executeQuery, withTransaction, sql } = require('../config/db');
const ApiError = require('../utils/apiError');
const { logAudit } = require('../utils/auditLogger');
const { applyStockMovement } = require('../services/stockService');
const { parsePagination, paginatedResponse } = require('../utils/queryPagination');

async function getStock(req, res, next) {
  try {
    const scopeType = req.query.scope === 'all'
      ? '1=1'
      : (req.query.scope === 'pan' ? 'sr.SaltpanId IS NOT NULL' : 'sr.SaltpanId IS NULL');
    const r = await executeQuery(`
      SELECT sr.*, p.ProductCode, p.ProductName, p.Category, p.Unit, p.ReorderLevelMT,
             COALESCE(sr.AreaLocation, s.Location) AS AreaLocation,
             COALESCE(sr.PlotName, lp.PlotName) AS PlotName,
             s.PanNumber, s.PanName,
             CASE WHEN sr.ClosingStockMT <= p.ReorderLevelMT AND sr.SaltpanId IS NULL THEN 1 ELSE 0 END AS IsLowStock
      FROM dbo.StockRegister sr
      INNER JOIN dbo.Products p ON p.ProductId = sr.ProductId
      LEFT JOIN dbo.Saltpans s ON s.SaltpanId = sr.SaltpanId
      LEFT JOIN dbo.LocationPlots lp ON lp.PlotId = s.PlotId
      WHERE p.IsActive = 1 AND ${scopeType}
      ORDER BY p.ProductId, sr.AreaLocation, sr.PlotName, s.PanNumber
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

      const dupDisp = await new s.Request(tx)
        .input('DispatchDate', s.Date, b.dispatchDate)
        .input('ProductId', s.Int, b.productId)
        .input('CustomerId', s.Int, b.customerId)
        .input('VehicleNumber', s.NVarChar(30), b.vehicleNumber)
        .input('QuantityMT', s.Decimal(14, 3), b.quantityMT)
        .query(`
          SELECT TOP 1 DispatchId FROM dbo.DispatchRegister
          WHERE DispatchDate = @DispatchDate
            AND ProductId = @ProductId
            AND CustomerId = @CustomerId
            AND LOWER(LTRIM(RTRIM(VehicleNumber))) = LOWER(LTRIM(RTRIM(@VehicleNumber)))
            AND QuantityMT = @QuantityMT
            AND DeliveryStatus <> 'CANCELLED'
        `);
      if (dupDisp.recordset[0]) {
        throw new ApiError(409, `Duplicate entry blocked: Dispatch already recorded for vehicle ${b.vehicleNumber} on ${b.dispatchDate}`);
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

async function listStockVerifications(req, res, next) {
  try {
    const result = await executeQuery(`
      SELECT TOP 100 sv.*, p.ProductCode, p.ProductName, p.Unit,
             s.PanNumber, s.Location, u.FullName AS VerifiedByName
      FROM dbo.StockVerifications sv
      INNER JOIN dbo.Products p ON p.ProductId = sv.ProductId
      LEFT JOIN dbo.Saltpans s ON s.SaltpanId = sv.SaltpanId
      LEFT JOIN dbo.Users u ON u.UserId = sv.VerifiedBy
      ORDER BY sv.VerifiedAt DESC
    `);
    res.json({ success: true, data: result.recordset });
  } catch (err) {
    next(err);
  }
}

async function verifyStock(req, res, next) {
  try {
    const {
      productId,
      saltpanId = null,
      comPort = 'COM7',
      baudRate = 9600,
      dataBits = 8,
      parity = 'None',
      stopBits = 1,
      flowControl = 'None',
      scaleWeightKg = 0,
      remarks = null,
    } = req.body;

    if (!productId) throw new ApiError(400, 'productId is required');
    const kg = Number(scaleWeightKg || 0);
    const verifiedMT = Number((kg / 1000).toFixed(3));

    const stockRes = await executeQuery(
      `SELECT TOP 1 ClosingStockMT FROM dbo.StockRegister
       WHERE ProductId = @ProductId AND ((@SaltpanId IS NULL AND SaltpanId IS NULL) OR SaltpanId = @SaltpanId)`,
      [
        { name: 'ProductId', type: sql.Int, value: Number(productId) },
        { name: 'SaltpanId', type: sql.Int, value: saltpanId ? Number(saltpanId) : null },
      ]
    );
    const erpStockMT = Number(stockRes.recordset[0]?.ClosingStockMT || 0);
    const varianceMT = Number((verifiedMT - erpStockMT).toFixed(3));
    const status = Math.abs(varianceMT) > 0.01 ? 'VARIANCE_DETECTED' : 'MATCHED';

    const ins = await executeQuery(
      `INSERT INTO dbo.StockVerifications (
         ProductId, SaltpanId, ComPort, BaudRate, DataBits, Parity, StopBits, FlowControl,
         ScaleWeightKg, VerifiedQuantityMT, ErpClosingStockMT, VarianceMT, VerificationStatus, Remarks, VerifiedBy
       )
       OUTPUT INSERTED.*
       VALUES (
         @ProductId, @SaltpanId, @ComPort, @BaudRate, @DataBits, @Parity, @StopBits, @FlowControl,
         @ScaleWeightKg, @VerifiedQuantityMT, @ErpClosingStockMT, @VarianceMT, @Status, @Remarks, @VerifiedBy
       )`,
      [
        { name: 'ProductId', type: sql.Int, value: Number(productId) },
        { name: 'SaltpanId', type: sql.Int, value: saltpanId ? Number(saltpanId) : null },
        { name: 'ComPort', type: sql.NVarChar(30), value: String(comPort) },
        { name: 'BaudRate', type: sql.Int, value: Number(baudRate) },
        { name: 'DataBits', type: sql.Int, value: Number(dataBits) },
        { name: 'Parity', type: sql.NVarChar(20), value: String(parity) },
        { name: 'StopBits', type: sql.Int, value: Number(stopBits) },
        { name: 'FlowControl', type: sql.NVarChar(20), value: String(flowControl) },
        { name: 'ScaleWeightKg', type: sql.Decimal(14, 3), value: kg },
        { name: 'VerifiedQuantityMT', type: sql.Decimal(14, 3), value: verifiedMT },
        { name: 'ErpClosingStockMT', type: sql.Decimal(14, 3), value: erpStockMT },
        { name: 'VarianceMT', type: sql.Decimal(14, 3), value: varianceMT },
        { name: 'Status', type: sql.NVarChar(30), value: status },
        { name: 'Remarks', type: sql.NVarChar(500), value: remarks },
        { name: 'VerifiedBy', type: sql.Int, value: req.user.userId },
      ]
    );

    if (status === 'VARIANCE_DETECTED') {
      const msg = `Weighbridge Stock Verification Variance: Scale ${verifiedMT} MT vs ERP ${erpStockMT} MT (Variance ${varianceMT} MT) on ${comPort}.`;
      await executeQuery(
        `INSERT INTO dbo.Notifications (RoleTarget, Title, Message, NotificationType, RelatedModule, RelatedRecordId)
         VALUES ('MANAGER', 'Stock Verification Variance', @Msg, 'STOCK_VERIFICATION', 'StockVerifications', @Id),
                ('MD', 'Stock Verification Variance', @Msg, 'STOCK_VERIFICATION', 'StockVerifications', @Id);`,
        [
          { name: 'Msg', type: sql.NVarChar(1000), value: msg },
          { name: 'Id', type: sql.Int, value: ins.recordset[0].VerificationId },
        ]
      );
    }

    res.status(201).json({ success: true, data: ins.recordset[0], message: `Stock verification saved (${status})` });
  } catch (err) {
    next(err);
  }
}

async function setOpeningStock(req, res, next) {
  try {
    const productId = Number(req.body.productId);
    const inputQty = Number(req.body.openingStockMT);
    const mode = (req.body.mode || 'SET').toUpperCase();
    const reason = (req.body.reason || 'Master Opening Stock Entry').trim();
    const takenDate = req.body.takenDate ? String(req.body.takenDate).slice(0, 10) : new Date().toISOString().slice(0, 10);
    const areaLocation = req.body.areaLocation ? String(req.body.areaLocation).trim() : null;
    const plotName = req.body.plotName ? String(req.body.plotName).trim() : null;
    const saltpanId = req.body.saltpanId ? Number(req.body.saltpanId) : null;

    if (!(inputQty >= 0)) {
      throw new ApiError(400, 'Opening stock must be 0 or greater');
    }

    const updated = await withTransaction(async (tx, s) => {
      const prodRes = await new s.Request(tx)
        .input('ProductId', s.Int, productId)
        .query(`SELECT ProductId, ProductName, Category, Unit FROM dbo.Products WHERE ProductId = @ProductId AND IsActive = 1`);
      const product = prodRes.recordset[0];
      if (!product) throw new ApiError(404, 'Product not found');

      const periodKey = String(product.Category || '').toUpperCase() === 'GYPSUM'
        ? 'GYPSUM_TAKEN_PERIOD_DAYS'
        : 'SALT_HARVESTING_PERIOD_DAYS';
      const periodRes = await new s.Request(tx)
        .input('Key', s.NVarChar(100), periodKey)
        .query(`SELECT TOP 1 SettingValue FROM dbo.ReportSettings WHERE SettingKey = @Key`);
      const periodDays = Math.max(1, parseInt(periodRes.recordset[0]?.SettingValue || (periodKey === 'GYPSUM_TAKEN_PERIOD_DAYS' ? '30' : '15'), 10) || 15);
      const nextHarvObj = new Date(`${takenDate}T00:00:00Z`);
      nextHarvObj.setUTCDate(nextHarvObj.getUTCDate() + periodDays);
      const nextHarvestDate = nextHarvObj.toISOString().slice(0, 10);

      let regRes = await new s.Request(tx)
        .input('ProductId', s.Int, productId)
        .input('SaltpanId', s.Int, saltpanId)
        .input('AreaLocation', s.NVarChar(100), areaLocation)
        .input('PlotName', s.NVarChar(150), plotName)
        .query(`
          SELECT * FROM dbo.StockRegister WITH (UPDLOCK, HOLDLOCK)
          WHERE ProductId = @ProductId
            AND ((@SaltpanId IS NULL AND SaltpanId IS NULL) OR SaltpanId = @SaltpanId)
            AND ISNULL(AreaLocation, '') = ISNULL(@AreaLocation, '')
            AND ISNULL(PlotName, '') = ISNULL(@PlotName, '')
        `);

      if (!regRes.recordset[0]) {
        await new s.Request(tx)
          .input('ProductId', s.Int, productId)
          .input('SaltpanId', s.Int, saltpanId)
          .input('AreaLocation', s.NVarChar(100), areaLocation)
          .input('PlotName', s.NVarChar(150), plotName)
          .input('UpdatedBy', s.Int, req.user.userId)
          .query(`INSERT INTO dbo.StockRegister (ProductId, SaltpanId, AreaLocation, PlotName, UpdatedBy) VALUES (@ProductId, @SaltpanId, @AreaLocation, @PlotName, @UpdatedBy)`);
        regRes = await new s.Request(tx)
          .input('ProductId', s.Int, productId)
          .input('SaltpanId', s.Int, saltpanId)
          .input('AreaLocation', s.NVarChar(100), areaLocation)
          .input('PlotName', s.NVarChar(150), plotName)
          .query(`
            SELECT * FROM dbo.StockRegister WITH (UPDLOCK, HOLDLOCK)
            WHERE ProductId = @ProductId
              AND ((@SaltpanId IS NULL AND SaltpanId IS NULL) OR SaltpanId = @SaltpanId)
              AND ISNULL(AreaLocation, '') = ISNULL(@AreaLocation, '')
              AND ISNULL(PlotName, '') = ISNULL(@PlotName, '')
          `);
      }

      const reg = regRes.recordset[0];
      const oldOpening = Number(reg.OpeningStockMT || 0);
      const oldClosing = Number(reg.ClosingStockMT || 0);
      const newOpening = mode === 'ADD'
        ? Number((oldOpening + inputQty).toFixed(3))
        : Number(inputQty.toFixed(3));
      const delta = Number((newOpening - oldOpening).toFixed(3));
      const newClosing = Number((oldClosing + delta).toFixed(3));

      if (newClosing < 0) {
        throw new ApiError(400, `Cannot reduce opening stock below dispatched quantity (resulting closing stock: ${newClosing} MT)`);
      }

      const updRes = await new s.Request(tx)
        .input('StockId', s.Int, reg.StockId)
        .input('Opening', s.Decimal(14, 3), newOpening)
        .input('Closing', s.Decimal(14, 3), newClosing)
        .input('TakenDate', s.Date, takenDate)
        .input('NextHarvestDate', s.Date, nextHarvestDate)
        .input('AreaLocation', s.NVarChar(100), areaLocation)
        .input('PlotName', s.NVarChar(150), plotName)
        .input('UpdatedBy', s.Int, req.user.userId)
        .query(`
          UPDATE dbo.StockRegister
          SET OpeningStockMT = @Opening,
              ClosingStockMT = @Closing,
              TakenDate = @TakenDate,
              NextHarvestDate = @NextHarvestDate,
              AreaLocation = COALESCE(@AreaLocation, AreaLocation),
              PlotName = COALESCE(@PlotName, PlotName),
              LastUpdatedAt = SYSUTCDATETIME(),
              UpdatedBy = @UpdatedBy
          OUTPUT INSERTED.*
          WHERE StockId = @StockId
        `);

      if (Math.abs(delta) > 0) {
        const txType = delta > 0 ? 'OPENING' : 'ADJUSTMENT_OUT';
        await new s.Request(tx)
          .input('ProductId', s.Int, productId)
          .input('TransactionType', s.NVarChar(30), txType)
          .input('QuantityMT', s.Decimal(14, 3), Math.abs(delta))
          .input('BalanceBeforeMT', s.Decimal(14, 3), oldClosing)
          .input('BalanceAfterMT', s.Decimal(14, 3), newClosing)
          .input('ReferenceType', s.NVarChar(40), 'MASTER_OPENING_STOCK')
          .input('ReferenceId', s.Int, reg.StockId)
          .input('Reason', s.NVarChar(400), reason)
          .input('UserId', s.Int, req.user.userId)
          .query(`
            INSERT INTO dbo.StockTransactions
              (ProductId, SaltpanId, TransactionType, QuantityMT, BalanceBeforeMT, BalanceAfterMT,
               ReferenceType, ReferenceId, Reason, CreatedBy, ApprovedBy)
            VALUES
              (@ProductId, NULL, @TransactionType, @QuantityMT, @BalanceBeforeMT, @BalanceAfterMT,
               @ReferenceType, @ReferenceId, @Reason, @UserId, @UserId)
          `);
      }

      await logAudit({
        transaction: tx,
        userId: req.user.userId,
        username: req.user.username,
        action: 'OPENING_STOCK',
        module: 'StockRegister',
        recordId: reg.StockId,
        previousValue: { openingMT: oldOpening, closingMT: oldClosing },
        newValue: { openingMT: newOpening, closingMT: newClosing },
        changeReason: reason,
        ipAddress: req.clientIp,
      });

      return { ...updRes.recordset[0], ProductName: product.ProductName, Unit: product.Unit };
    });

    res.status(201).json({ success: true, message: 'Opening stock saved and mapped to Stock Register', data: updated });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  getStock,
  listStockTransactions,
  adjustStock,
  setOpeningStock,
  listDispatches,
  createDispatch,
  updateDispatchStatus,
  listStockVerifications,
  verifyStock,
};
