const fs = require('fs');
const path = require('path');
const PDFDocument = require('pdfkit');
const { executeQuery, withTransaction, sql } = require('../config/db');
const ApiError = require('../utils/apiError');
const { logAudit } = require('../utils/auditLogger');
const { applyStockMovement } = require('../services/stockService');

const round2 = (n) => Number(Number(n || 0).toFixed(2));
const round3 = (n) => Number(Number(n || 0).toFixed(3));

let tradeSchemaEnsured = false;

async function ensureTradeSchema() {
  if (tradeSchemaEnsured) return;
  await executeQuery(`
    IF OBJECT_ID('dbo.PurchaseOrders', 'U') IS NULL
    BEGIN
      CREATE TABLE dbo.PurchaseOrders (
        PoId               INT IDENTITY(1,1) PRIMARY KEY,
        PoNumber           NVARCHAR(40) NOT NULL UNIQUE,
        PoDate             DATE NOT NULL,
        SupplierId         INT NULL,
        SupplierName       NVARCHAR(150) NOT NULL,
        ProductId          INT NOT NULL,
        ProductName        NVARCHAR(150) NOT NULL,
        OrderedQuantityMT  DECIMAL(14,3) NOT NULL,
        RatePerMT          DECIMAL(14,2) NOT NULL,
        TotalAmount        DECIMAL(16,2) NOT NULL,
        ReceivedQuantityMT DECIMAL(14,3) NOT NULL DEFAULT 0,
        Status             NVARCHAR(30) NOT NULL DEFAULT 'OPEN',
        Remarks            NVARCHAR(400) NULL,
        CreatedBy          INT NOT NULL,
        CreatedAt          DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME(),
        UpdatedAt          DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME()
      );
    END

    IF OBJECT_ID('dbo.GoodsReceiptNotes', 'U') IS NULL
    BEGIN
      CREATE TABLE dbo.GoodsReceiptNotes (
        GrnId              INT IDENTITY(1,1) PRIMARY KEY,
        GrnNumber          NVARCHAR(40) NOT NULL UNIQUE,
        GrnDate            DATE NOT NULL,
        PoId               INT NULL,
        PoNumber           NVARCHAR(40) NULL,
        SupplierId         INT NULL,
        SupplierName       NVARCHAR(150) NOT NULL,
        ProductId          INT NOT NULL,
        ProductName        NVARCHAR(150) NOT NULL,
        OrderedQuantityMT  DECIMAL(14,3) NOT NULL DEFAULT 0,
        ReceivedQuantityMT DECIMAL(14,3) NOT NULL,
        AcceptedQuantityMT DECIMAL(14,3) NOT NULL,
        RejectedQuantityMT DECIMAL(14,3) NOT NULL DEFAULT 0,
        Remarks            NVARCHAR(400) NULL,
        StockUpdated       BIT NOT NULL DEFAULT 0,
        CreatedBy          INT NOT NULL,
        CreatedAt          DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME()
      );
    END

    IF OBJECT_ID('dbo.DeliveryChallans', 'U') IS NULL
    BEGIN
      CREATE TABLE dbo.DeliveryChallans (
        ChallanId       INT IDENTITY(1,1) PRIMARY KEY,
        ChallanNumber   NVARCHAR(40) NOT NULL UNIQUE,
        ChallanDate     DATE NOT NULL,
        CustomerId      INT NOT NULL,
        CustomerName    NVARCHAR(150) NOT NULL,
        CustomerAddress NVARCHAR(300) NULL,
        CustomerPoRef   NVARCHAR(80) NULL,
        Remarks         NVARCHAR(500) NULL,
        TotalQuantityMT DECIMAL(14,3) NOT NULL DEFAULT 0,
        TotalCost       DECIMAL(16,2) NOT NULL DEFAULT 0,
        Status          NVARCHAR(30) NOT NULL DEFAULT 'DRAFT',
        StockDispatched BIT NOT NULL DEFAULT 0,
        SalesInvoiceId  INT NULL,
        PreparedById    INT NOT NULL,
        PreparedByName  NVARCHAR(120) NULL,
        CreatedAt       DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME(),
        UpdatedAt       DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME()
      );
    END

    IF OBJECT_ID('dbo.DeliveryChallanItems', 'U') IS NULL
    BEGIN
      CREATE TABLE dbo.DeliveryChallanItems (
        ChallanItemId INT IDENTITY(1,1) PRIMARY KEY,
        ChallanId     INT NOT NULL,
        SerialNo      INT NOT NULL,
        ProductId     INT NOT NULL,
        ProductName   NVARCHAR(150) NOT NULL,
        QuantityMT    DECIMAL(14,3) NOT NULL,
        RatePerMT     DECIMAL(14,2) NOT NULL DEFAULT 0,
        TotalCost     DECIMAL(16,2) NOT NULL DEFAULT 0
      );
      CREATE INDEX IX_DeliveryChallanItems_ChallanId ON dbo.DeliveryChallanItems (ChallanId);
    END

    IF OBJECT_ID('dbo.LorryEntries', 'U') IS NULL
    BEGIN
      CREATE TABLE dbo.LorryEntries (
        LorryEntryId    INT IDENTITY(1,1) PRIMARY KEY,
        EntryDate       DATE NOT NULL,
        CustomerId      INT NULL,
        CustomerName    NVARCHAR(150) NOT NULL,
        UnloadingPoint  NVARCHAR(200) NULL,
        LorryInCount    INT NOT NULL DEFAULT 0,
        LorryOutCount   INT NOT NULL DEFAULT 0,
        TotalQuantityMT  DECIMAL(14,3) NOT NULL DEFAULT 0,
        LorryDetailsJson NVARCHAR(MAX) NULL,
        Remarks          NVARCHAR(400) NULL,
        CreatedBy        INT NOT NULL,
        CreatedAt        DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME()
      );
    END
    IF COL_LENGTH('dbo.LorryEntries', 'LorryDetailsJson') IS NULL
      ALTER TABLE dbo.LorryEntries ADD LorryDetailsJson NVARCHAR(MAX) NULL;
  `);
  tradeSchemaEnsured = true;
}

async function generateSeqNumber(tx, s, tableName, colName, prefix, dateVal) {
  const year = new Date(dateVal || Date.now()).getFullYear();
  const fullPrefix = `${prefix}-${year}-`;
  const req = tx ? new s.Request(tx) : null;
  const rows = req
    ? (await req.input('P', s.NVarChar(40), `${fullPrefix}%`).query(`SELECT ${colName} AS Num FROM dbo.${tableName} WHERE ${colName} LIKE @P`)).recordset
    : (await executeQuery(`SELECT ${colName} AS Num FROM dbo.${tableName} WHERE ${colName} LIKE @P`, [{ name: 'P', type: sql.NVarChar(40), value: `${fullPrefix}%` }])).recordset;
  let maxSeq = 0;
  const re = new RegExp(`^${prefix}-\\d{4}-(\\d+)$`);
  for (const r of rows) {
    const m = String(r.Num || '').match(re);
    if (m) {
      const n = parseInt(m[1], 10);
      if (n > maxSeq) maxSeq = n;
    }
  }
  return `${fullPrefix}${String(maxSeq + 1).padStart(4, '0')}`;
}

// ── PURCHASE ORDERS ───────────────────────────────────────────
async function getNextPoNumber(req, res, next) {
  try {
    await ensureTradeSchema();
    const num = await generateSeqNumber(null, sql, 'PurchaseOrders', 'PoNumber', 'PO', req.query.date);
    res.json({ success: true, data: { poNumber: num } });
  } catch (err) {
    next(err);
  }
}

async function listPurchaseOrders(req, res, next) {
  try {
    await ensureTradeSchema();
    const resDb = await executeQuery(`
      SELECT po.*, u.FullName AS CreatedByName
      FROM dbo.PurchaseOrders po
      LEFT JOIN dbo.Users u ON u.UserId = po.CreatedBy
      ORDER BY po.PoDate DESC, po.PoId DESC
    `);
    res.json({ success: true, data: resDb.recordset });
  } catch (err) {
    next(err);
  }
}

async function createPurchaseOrder(req, res, next) {
  try {
    await ensureTradeSchema();
    const { poDate, supplierId, supplierName, productId, orderedQuantityMT, ratePerMT, remarks } = req.body;
    const qty = round3(orderedQuantityMT);
    const rate = round2(ratePerMT);
    if (!(qty > 0)) throw new ApiError(400, 'Ordered quantity must be greater than zero');
    if (rate < 0) throw new ApiError(400, 'Rate must be zero or positive');
    const prodId = parseInt(productId, 10);
    if (!prodId) throw new ApiError(400, 'Please select a product');

    const created = await withTransaction(async (tx, s) => {
      const prodRes = await new s.Request(tx)
        .input('Id', s.Int, prodId)
        .query(`SELECT ProductId, ProductName FROM dbo.Products WHERE ProductId = @Id`);
      const prod = prodRes.recordset[0];
      if (!prod) throw new ApiError(404, 'Product not found');

      let finalSupplierName = String(supplierName || '').trim();
      const supId = supplierId ? parseInt(supplierId, 10) : null;
      if (supId) {
        const supRes = await new s.Request(tx)
          .input('Id', s.Int, supId)
          .query(`SELECT SupplierName FROM dbo.GoodsSuppliers WHERE SupplierId = @Id`);
        if (supRes.recordset[0]) finalSupplierName = supRes.recordset[0].SupplierName;
      }
      if (!finalSupplierName) throw new ApiError(400, 'Supplier is required');

      const poNumber = req.body.poNumber?.trim()
        || await generateSeqNumber(tx, s, 'PurchaseOrders', 'PoNumber', 'PO', poDate);
      const totalAmount = round2(qty * rate);

      const ins = await new s.Request(tx)
        .input('PoNumber', s.NVarChar(40), poNumber)
        .input('PoDate', s.Date, poDate || new Date().toISOString().slice(0, 10))
        .input('SupplierId', s.Int, supId)
        .input('SupplierName', s.NVarChar(150), finalSupplierName)
        .input('ProductId', s.Int, prod.ProductId)
        .input('ProductName', s.NVarChar(150), prod.ProductName)
        .input('OrderedQuantityMT', s.Decimal(14, 3), qty)
        .input('RatePerMT', s.Decimal(14, 2), rate)
        .input('TotalAmount', s.Decimal(16, 2), totalAmount)
        .input('Remarks', s.NVarChar(400), remarks || null)
        .input('CreatedBy', s.Int, req.user.userId)
        .query(`
          INSERT INTO dbo.PurchaseOrders
            (PoNumber, PoDate, SupplierId, SupplierName, ProductId, ProductName, OrderedQuantityMT, RatePerMT, TotalAmount, Remarks, CreatedBy)
          OUTPUT INSERTED.*
          VALUES
            (@PoNumber, @PoDate, @SupplierId, @SupplierName, @ProductId, @ProductName, @OrderedQuantityMT, @RatePerMT, @TotalAmount, @Remarks, @CreatedBy)
        `);
      await logAudit({
        transaction: tx,
        userId: req.user.userId,
        username: req.user.username || 'SYSTEM',
        action: 'CREATE',
        module: 'PurchaseOrders',
        recordId: ins.recordset[0].PoId,
        newValue: ins.recordset[0],
        ipAddress: req.clientIp || req.ip,
      });
      return ins.recordset[0];
    });

    res.status(201).json({ success: true, data: created });
  } catch (err) {
    next(err);
  }
}

// ── GOODS RECEIPT NOTES (GRN) ─────────────────────────────────
async function getNextGrnNumber(req, res, next) {
  try {
    await ensureTradeSchema();
    const num = await generateSeqNumber(null, sql, 'GoodsReceiptNotes', 'GrnNumber', 'GRN', req.query.date);
    res.json({ success: true, data: { grnNumber: num } });
  } catch (err) {
    next(err);
  }
}

async function listGrns(req, res, next) {
  try {
    await ensureTradeSchema();
    const resDb = await executeQuery(`
      SELECT g.*, u.FullName AS CreatedByName
      FROM dbo.GoodsReceiptNotes g
      LEFT JOIN dbo.Users u ON u.UserId = g.CreatedBy
      ORDER BY g.GrnDate DESC, g.GrnId DESC
    `);
    res.json({ success: true, data: resDb.recordset });
  } catch (err) {
    next(err);
  }
}

async function createGrn(req, res, next) {
  try {
    await ensureTradeSchema();
    const {
      grnDate, poId, supplierId, supplierName, productId,
      orderedQuantityMT, receivedQuantityMT, acceptedQuantityMT, rejectedQuantityMT, remarks,
    } = req.body;

    const recvQty = round3(receivedQuantityMT);
    const accQty = round3(acceptedQuantityMT);
    const rejQty = rejectedQuantityMT != null ? round3(rejectedQuantityMT) : round3(Math.max(0, recvQty - accQty));
    if (!(recvQty > 0)) throw new ApiError(400, 'Received quantity must be greater than zero');
    if (accQty < 0 || rejQty < 0) throw new ApiError(400, 'Accepted and rejected quantities cannot be negative');
    if (round3(accQty + rejQty) > round3(recvQty + 0.001)) {
      throw new ApiError(400, 'Accepted + Rejected quantity cannot exceed Received quantity');
    }

    const created = await withTransaction(async (tx, s) => {
      let poRow = null;
      const parsedPoId = poId ? parseInt(poId, 10) : null;
      if (parsedPoId) {
        const poRes = await new s.Request(tx)
          .input('PoId', s.Int, parsedPoId)
          .query(`SELECT * FROM dbo.PurchaseOrders WITH (UPDLOCK, HOLDLOCK) WHERE PoId = @PoId`);
        poRow = poRes.recordset[0];
        if (!poRow) throw new ApiError(404, 'Referenced Purchase Order not found');
      }

      const prodId = poRow ? poRow.ProductId : parseInt(productId, 10);
      if (!prodId) throw new ApiError(400, 'Product is required');
      const prodRes = await new s.Request(tx)
        .input('Id', s.Int, prodId)
        .query(`SELECT ProductId, ProductName FROM dbo.Products WHERE ProductId = @Id`);
      const prod = prodRes.recordset[0];
      if (!prod) throw new ApiError(404, 'Product not found');

      let supId = poRow ? poRow.SupplierId : (supplierId ? parseInt(supplierId, 10) : null);
      let finalSupplierName = poRow ? poRow.SupplierName : String(supplierName || '').trim();
      if (!poRow && supId) {
        const supRes = await new s.Request(tx).input('Id', s.Int, supId).query(`SELECT SupplierName FROM dbo.GoodsSuppliers WHERE SupplierId = @Id`);
        if (supRes.recordset[0]) finalSupplierName = supRes.recordset[0].SupplierName;
      }
      if (!finalSupplierName) throw new ApiError(400, 'Supplier is required');

      const ordQty = poRow ? Number(poRow.OrderedQuantityMT) : round3(orderedQuantityMT || recvQty);
      const grnNumber = req.body.grnNumber?.trim()
        || await generateSeqNumber(tx, s, 'GoodsReceiptNotes', 'GrnNumber', 'GRN', grnDate);

      const ins = await new s.Request(tx)
        .input('GrnNumber', s.NVarChar(40), grnNumber)
        .input('GrnDate', s.Date, grnDate || new Date().toISOString().slice(0, 10))
        .input('PoId', s.Int, poRow ? poRow.PoId : null)
        .input('PoNumber', s.NVarChar(40), poRow ? poRow.PoNumber : null)
        .input('SupplierId', s.Int, supId)
        .input('SupplierName', s.NVarChar(150), finalSupplierName)
        .input('ProductId', s.Int, prod.ProductId)
        .input('ProductName', s.NVarChar(150), prod.ProductName)
        .input('OrderedQuantityMT', s.Decimal(14, 3), ordQty)
        .input('ReceivedQuantityMT', s.Decimal(14, 3), recvQty)
        .input('AcceptedQuantityMT', s.Decimal(14, 3), accQty)
        .input('RejectedQuantityMT', s.Decimal(14, 3), rejQty)
        .input('Remarks', s.NVarChar(400), remarks || null)
        .input('StockUpdated', s.Bit, accQty > 0 ? 1 : 0)
        .input('CreatedBy', s.Int, req.user.userId)
        .query(`
          INSERT INTO dbo.GoodsReceiptNotes
            (GrnNumber, GrnDate, PoId, PoNumber, SupplierId, SupplierName, ProductId, ProductName,
             OrderedQuantityMT, ReceivedQuantityMT, AcceptedQuantityMT, RejectedQuantityMT, Remarks, StockUpdated, CreatedBy)
          OUTPUT INSERTED.*
          VALUES
            (@GrnNumber, @GrnDate, @PoId, @PoNumber, @SupplierId, @SupplierName, @ProductId, @ProductName,
             @OrderedQuantityMT, @ReceivedQuantityMT, @AcceptedQuantityMT, @RejectedQuantityMT, @Remarks, @StockUpdated, @CreatedBy)
        `);
      const grn = ins.recordset[0];

      // Automatically update purchase stock based on ACCEPTED GRN quantity
      if (accQty > 0) {
        await applyStockMovement({
          transaction: tx,
          productId: prod.ProductId,
          transactionType: 'PURCHASE_RECEIPT',
          quantityMT: accQty,
          referenceType: 'GoodsReceiptNotes',
          referenceId: grn.GrnId,
          reason: `GRN ${grnNumber}${poRow ? ` against PO ${poRow.PoNumber}` : ''}`,
          idempotencyKey: `GRN_${grn.GrnId}`,
          userId: req.user.userId,
          approvedBy: req.user.userId,
        });
      }

      // Update PO received quantity & status
      if (poRow) {
        const newReceived = round3(Number(poRow.ReceivedQuantityMT || 0) + accQty);
        const newStatus = newReceived >= Number(poRow.OrderedQuantityMT) ? 'COMPLETED' : (newReceived > 0 ? 'PARTIAL' : 'OPEN');
        await new s.Request(tx)
          .input('PoId', s.Int, poRow.PoId)
          .input('Received', s.Decimal(14, 3), newReceived)
          .input('Status', s.NVarChar(30), newStatus)
          .query(`
            UPDATE dbo.PurchaseOrders
            SET ReceivedQuantityMT = @Received, Status = @Status, UpdatedAt = SYSUTCDATETIME()
            WHERE PoId = @PoId
          `);
      }

      await logAudit({
        transaction: tx,
        userId: req.user.userId,
        username: req.user.username || 'SYSTEM',
        action: 'CREATE',
        module: 'GoodsReceiptNotes',
        recordId: grn.GrnId,
        newValue: grn,
        ipAddress: req.clientIp || req.ip,
      });

      return grn;
    });

    res.status(201).json({
      success: true,
      message: `GRN ${created.GrnNumber} saved. ${accQty > 0 ? `Stock increased by ${accQty} MT (Accepted Qty).` : ''}`,
      data: created,
    });
  } catch (err) {
    next(err);
  }
}

async function updateGrn(req, res, next) {
  try {
    await ensureTradeSchema();
    const grnId = parseInt(req.params.id, 10);
    const {
      grnDate, orderedQuantityMT, receivedQuantityMT, acceptedQuantityMT, rejectedQuantityMT, remarks,
    } = req.body;

    const recvQty = round3(receivedQuantityMT);
    const accQty = round3(acceptedQuantityMT);
    const rejQty = rejectedQuantityMT != null ? round3(rejectedQuantityMT) : round3(Math.max(0, recvQty - accQty));
    if (!(recvQty > 0)) throw new ApiError(400, 'Received quantity must be greater than zero');
    if (accQty < 0 || rejQty < 0) throw new ApiError(400, 'Accepted and rejected quantities cannot be negative');
    if (round3(accQty + rejQty) > round3(recvQty + 0.001)) {
      throw new ApiError(400, 'Accepted + Rejected quantity cannot exceed Received quantity');
    }

    const updated = await withTransaction(async (tx, s) => {
      const oldRes = await new s.Request(tx)
        .input('GrnId', s.Int, grnId)
        .query(`SELECT * FROM dbo.GoodsReceiptNotes WITH (UPDLOCK, HOLDLOCK) WHERE GrnId = @GrnId`);
      const old = oldRes.recordset[0];
      if (!old) throw new ApiError(404, 'GRN not found');

      const oldAcc = round3(old.AcceptedQuantityMT || 0);
      const delta = round3(accQty - oldAcc);
      const ordQty = orderedQuantityMT != null ? round3(orderedQuantityMT) : Number(old.OrderedQuantityMT || 0);

      const updRes = await new s.Request(tx)
        .input('GrnId', s.Int, grnId)
        .input('GrnDate', s.Date, grnDate || old.GrnDate)
        .input('OrderedQuantityMT', s.Decimal(14, 3), ordQty)
        .input('ReceivedQuantityMT', s.Decimal(14, 3), recvQty)
        .input('AcceptedQuantityMT', s.Decimal(14, 3), accQty)
        .input('RejectedQuantityMT', s.Decimal(14, 3), rejQty)
        .input('Remarks', s.NVarChar(400), remarks !== undefined ? (remarks || null) : old.Remarks)
        .query(`
          UPDATE dbo.GoodsReceiptNotes
          SET GrnDate = @GrnDate,
              OrderedQuantityMT = @OrderedQuantityMT,
              ReceivedQuantityMT = @ReceivedQuantityMT,
              AcceptedQuantityMT = @AcceptedQuantityMT,
              RejectedQuantityMT = @RejectedQuantityMT,
              Remarks = @Remarks
          OUTPUT INSERTED.*
          WHERE GrnId = @GrnId
        `);
      const nextGrn = updRes.recordset[0];

      // Adjust stock by delta if accepted quantity changed
      if (delta !== 0) {
        await applyStockMovement({
          transaction: tx,
          productId: old.ProductId,
          transactionType: delta > 0 ? 'ADJUSTMENT_IN' : 'ADJUSTMENT_OUT',
          quantityMT: Math.abs(delta),
          referenceType: 'GoodsReceiptNotes',
          referenceId: grnId,
          reason: `GRN ${old.GrnNumber} edit adjustment (${oldAcc} -> ${accQty})`,
          idempotencyKey: `GRN_EDIT_${grnId}_${Date.now()}`,
          userId: req.user.userId,
          approvedBy: req.user.userId,
        });
      }

      // Sync linked PO received qty & status if linked
      if (old.PoId && delta !== 0) {
        const poRes = await new s.Request(tx)
          .input('PoId', s.Int, old.PoId)
          .query(`SELECT * FROM dbo.PurchaseOrders WITH (UPDLOCK, HOLDLOCK) WHERE PoId = @PoId`);
        const po = poRes.recordset[0];
        if (po) {
          const newReceived = Math.max(0, round3(Number(po.ReceivedQuantityMT || 0) + delta));
          const newStatus = newReceived >= Number(po.OrderedQuantityMT) ? 'COMPLETED' : (newReceived > 0 ? 'PARTIAL' : 'OPEN');
          await new s.Request(tx)
            .input('PoId', s.Int, old.PoId)
            .input('Received', s.Decimal(14, 3), newReceived)
            .input('Status', s.NVarChar(30), newStatus)
            .query(`UPDATE dbo.PurchaseOrders SET ReceivedQuantityMT = @Received, Status = @Status, UpdatedAt = SYSUTCDATETIME() WHERE PoId = @PoId`);
        }
      }

      await logAudit({
        transaction: tx,
        userId: req.user.userId,
        username: req.user.username || 'SYSTEM',
        action: 'UPDATE',
        module: 'GoodsReceiptNotes',
        recordId: grnId,
        previousValue: old,
        newValue: nextGrn,
        ipAddress: req.clientIp || req.ip,
      });

      return nextGrn;
    });

    res.json({ success: true, message: `GRN ${updated.GrnNumber} updated.`, data: updated });
  } catch (err) {
    next(err);
  }
}

// ── DELIVERY CHALLANS ─────────────────────────────────────────
async function getNextChallanNumber(req, res, next) {
  try {
    await ensureTradeSchema();
    const num = await generateSeqNumber(null, sql, 'DeliveryChallans', 'ChallanNumber', 'DC', req.query.date);
    res.json({ success: true, data: { challanNumber: num } });
  } catch (err) {
    next(err);
  }
}

async function listDeliveryChallans(req, res, next) {
  try {
    await ensureTradeSchema();
    const conds = ['1=1'];
    const params = [];
    if (req.query.customerId) {
      conds.push('dc.CustomerId = @CustomerId');
      params.push({ name: 'CustomerId', type: sql.Int, value: parseInt(req.query.customerId, 10) });
    }
    if (req.query.status) {
      conds.push('dc.Status = @Status');
      params.push({ name: 'Status', type: sql.NVarChar(30), value: String(req.query.status).toUpperCase() });
    }
    if (req.query.startDate) {
      conds.push('dc.ChallanDate >= @StartDate');
      params.push({ name: 'StartDate', type: sql.Date, value: req.query.startDate });
    }
    if (req.query.endDate) {
      conds.push('dc.ChallanDate <= @EndDate');
      params.push({ name: 'EndDate', type: sql.Date, value: req.query.endDate });
    }

    const dcRes = await executeQuery(
      `SELECT dc.* FROM dbo.DeliveryChallans dc WHERE ${conds.join(' AND ')} ORDER BY dc.ChallanDate DESC, dc.ChallanId DESC`,
      params
    );
    const itemsRes = await executeQuery(`SELECT * FROM dbo.DeliveryChallanItems ORDER BY ChallanId, SerialNo`);
    const itemsMap = new Map();
    for (const it of itemsRes.recordset) {
      if (!itemsMap.has(it.ChallanId)) itemsMap.set(it.ChallanId, []);
      itemsMap.get(it.ChallanId).push(it);
    }
    const rows = dcRes.recordset.map((dc) => ({ ...dc, items: itemsMap.get(dc.ChallanId) || [] }));
    res.json({ success: true, data: rows });
  } catch (err) {
    next(err);
  }
}

async function createDeliveryChallan(req, res, next) {
  try {
    await ensureTradeSchema();
    const {
      challanDate, customerId, customerAddress, customerPoRef, remarks, items, status: reqStatus,
    } = req.body;
    const custId = parseInt(customerId, 10);
    if (!custId) throw new ApiError(400, 'Please select a customer');
    if (!Array.isArray(items) || items.length === 0) {
      throw new ApiError(400, 'Add at least one product item to the Delivery Challan');
    }
    const desiredStatus = String(reqStatus || 'CONFIRMED').toUpperCase() === 'DRAFT' ? 'DRAFT' : 'CONFIRMED';

    const created = await withTransaction(async (tx, s) => {
      const custRes = await new s.Request(tx)
        .input('Id', s.Int, custId)
        .query(`SELECT CustomerId, CustomerName, Address, Location FROM dbo.Customers WHERE CustomerId = @Id`);
      const customer = custRes.recordset[0];
      if (!customer) throw new ApiError(404, 'Customer not found');

      const preparedItems = [];
      let totalQty = 0;
      let totalCost = 0;

      for (let i = 0; i < items.length; i += 1) {
        const raw = items[i];
        const prodId = parseInt(raw.productId, 10);
        const qty = round3(raw.quantityMT);
        const rate = round2(raw.ratePerMT || 0);
        if (!prodId || !(qty > 0)) {
          throw new ApiError(400, `Row ${i + 1}: Valid product and quantity > 0 are required`);
        }

        const pRes = await new s.Request(tx)
          .input('ProductId', s.Int, prodId)
          .query(`
            SELECT p.ProductId, p.ProductName, ISNULL(sr.ClosingStockMT, 0) AS AvailableStockMT
            FROM dbo.Products p
            LEFT JOIN dbo.StockRegister sr ON sr.ProductId = p.ProductId AND sr.SaltpanId IS NULL
            WHERE p.ProductId = @ProductId
          `);
        const prod = pRes.recordset[0];
        if (!prod) throw new ApiError(404, `Row ${i + 1}: Product not found`);

        if (desiredStatus === 'CONFIRMED' && qty > Number(prod.AvailableStockMT)) {
          throw new ApiError(
            400,
            `Insufficient stock for ${prod.ProductName}. Available: ${round3(prod.AvailableStockMT)} MT, requested: ${qty} MT.`
          );
        }

        const lineTotal = round2(qty * rate);
        totalQty = round3(totalQty + qty);
        totalCost = round2(totalCost + lineTotal);
        preparedItems.push({
          serialNo: i + 1,
          productId: prod.ProductId,
          productName: prod.ProductName,
          quantityMT: qty,
          ratePerMT: rate,
          totalCost: lineTotal,
        });
      }

      const challanNumber = await generateSeqNumber(tx, s, 'DeliveryChallans', 'ChallanNumber', 'DC', challanDate);
      const finalAddress = String(customerAddress || customer.Address || customer.Location || '').trim();

      const dcIns = await new s.Request(tx)
        .input('ChallanNumber', s.NVarChar(40), challanNumber)
        .input('ChallanDate', s.Date, challanDate || new Date().toISOString().slice(0, 10))
        .input('CustomerId', s.Int, customer.CustomerId)
        .input('CustomerName', s.NVarChar(150), customer.CustomerName)
        .input('CustomerAddress', s.NVarChar(300), finalAddress || null)
        .input('CustomerPoRef', s.NVarChar(80), customerPoRef || null)
        .input('Remarks', s.NVarChar(500), remarks || null)
        .input('TotalQuantityMT', s.Decimal(14, 3), totalQty)
        .input('TotalCost', s.Decimal(16, 2), totalCost)
        .input('Status', s.NVarChar(30), desiredStatus)
        .input('StockDispatched', s.Bit, desiredStatus === 'CONFIRMED' ? 1 : 0)
        .input('PreparedById', s.Int, req.user.userId)
        .input('PreparedByName', s.NVarChar(120), req.user.fullName || req.user.username)
        .query(`
          INSERT INTO dbo.DeliveryChallans
            (ChallanNumber, ChallanDate, CustomerId, CustomerName, CustomerAddress, CustomerPoRef, Remarks,
             TotalQuantityMT, TotalCost, Status, StockDispatched, PreparedById, PreparedByName)
          OUTPUT INSERTED.*
          VALUES
            (@ChallanNumber, @ChallanDate, @CustomerId, @CustomerName, @CustomerAddress, @CustomerPoRef, @Remarks,
             @TotalQuantityMT, @TotalCost, @Status, @StockDispatched, @PreparedById, @PreparedByName)
        `);
      const dc = dcIns.recordset[0];

      for (const it of preparedItems) {
        await new s.Request(tx)
          .input('ChallanId', s.Int, dc.ChallanId)
          .input('SerialNo', s.Int, it.serialNo)
          .input('ProductId', s.Int, it.productId)
          .input('ProductName', s.NVarChar(150), it.productName)
          .input('QuantityMT', s.Decimal(14, 3), it.quantityMT)
          .input('RatePerMT', s.Decimal(14, 2), it.ratePerMT)
          .input('TotalCost', s.Decimal(16, 2), it.totalCost)
          .query(`
            INSERT INTO dbo.DeliveryChallanItems
              (ChallanId, SerialNo, ProductId, ProductName, QuantityMT, RatePerMT, TotalCost)
            VALUES
              (@ChallanId, @SerialNo, @ProductId, @ProductName, @QuantityMT, @RatePerMT, @TotalCost)
          `);

        // Update available stock ONLY ONCE when delivery is confirmed
        if (desiredStatus === 'CONFIRMED') {
          await applyStockMovement({
            transaction: tx,
            productId: it.productId,
            transactionType: 'DISPATCH',
            quantityMT: it.quantityMT,
            referenceType: 'DeliveryChallans',
            referenceId: dc.ChallanId,
            reason: `Delivery Challan ${challanNumber} to ${customer.CustomerName}`,
            idempotencyKey: `DC_${dc.ChallanId}_${it.serialNo}`,
            userId: req.user.userId,
            approvedBy: req.user.userId,
          });
        }
      }

      await logAudit({
        transaction: tx,
        userId: req.user.userId,
        username: req.user.username || 'SYSTEM',
        action: 'CREATE',
        module: 'DeliveryChallans',
        recordId: dc.ChallanId,
        newValue: { ...dc, items: preparedItems },
        ipAddress: req.clientIp || req.ip,
      });

      const responseItems = preparedItems.map((it) => ({
        SerialNo: it.serialNo,
        ProductId: it.productId,
        ProductName: it.productName,
        QuantityMT: it.quantityMT,
        RatePerMT: it.ratePerMT,
        TotalCost: it.totalCost,
      }));
      return { ...dc, items: responseItems };
    });

    res.status(201).json({
      success: true,
      message: desiredStatus === 'DRAFT'
        ? `Draft Challan ${created.ChallanNumber} saved (stock not deducted yet).`
        : `Delivery Challan ${created.ChallanNumber} confirmed and stock dispatched.`,
      data: created,
    });
  } catch (err) {
    next(err);
  }
}

async function confirmDeliveryChallan(req, res, next) {
  try {
    await ensureTradeSchema();
    const challanId = parseInt(req.params.id, 10);
    const updated = await withTransaction(async (tx, s) => {
      const dcRes = await new s.Request(tx)
        .input('Id', s.Int, challanId)
        .query(`SELECT * FROM dbo.DeliveryChallans WITH (UPDLOCK, HOLDLOCK) WHERE ChallanId = @Id`);
      const dc = dcRes.recordset[0];
      if (!dc) throw new ApiError(404, 'Delivery Challan not found');
      if (dc.StockDispatched) {
        throw new ApiError(409, `Challan ${dc.ChallanNumber} is already confirmed and dispatched.`);
      }

      const itemsRes = await new s.Request(tx)
        .input('Id', s.Int, challanId)
        .query(`SELECT * FROM dbo.DeliveryChallanItems WHERE ChallanId = @Id ORDER BY SerialNo`);

      for (const it of itemsRes.recordset) {
        await applyStockMovement({
          transaction: tx,
          productId: it.ProductId,
          transactionType: 'DISPATCH',
          quantityMT: Number(it.QuantityMT),
          referenceType: 'DeliveryChallans',
          referenceId: dc.ChallanId,
          reason: `Delivery Challan ${dc.ChallanNumber} to ${dc.CustomerName}`,
          idempotencyKey: `DC_${dc.ChallanId}_${it.SerialNo}`,
          userId: req.user.userId,
          approvedBy: req.user.userId,
        });
      }

      const upd = await new s.Request(tx)
        .input('Id', s.Int, challanId)
        .query(`
          UPDATE dbo.DeliveryChallans
          SET Status = 'CONFIRMED', StockDispatched = 1, UpdatedAt = SYSUTCDATETIME()
          OUTPUT INSERTED.*
          WHERE ChallanId = @Id
        `);
      return upd.recordset[0];
    });

    res.json({ success: true, message: `Challan ${updated.ChallanNumber} confirmed and stock dispatched.`, data: updated });
  } catch (err) {
    next(err);
  }
}

async function markChallanInvoiced(req, res, next) {
  try {
    await ensureTradeSchema();
    const challanId = parseInt(req.params.id, 10);
    const salesInvoiceId = req.body.salesInvoiceId ? parseInt(req.body.salesInvoiceId, 10) : null;
    const upd = await executeQuery(
      `UPDATE dbo.DeliveryChallans
       SET Status = 'INVOICED', SalesInvoiceId = @InvoiceId, UpdatedAt = SYSUTCDATETIME()
       OUTPUT INSERTED.*
       WHERE ChallanId = @Id`,
      [
        { name: 'Id', type: sql.Int, value: challanId },
        { name: 'InvoiceId', type: sql.Int, value: salesInvoiceId },
      ]
    );
    if (!upd.recordset[0]) throw new ApiError(404, 'Delivery Challan not found');
    res.json({ success: true, data: upd.recordset[0] });
  } catch (err) {
    next(err);
  }
}

async function downloadChallanPdf(req, res, next) {
  try {
    await ensureTradeSchema();
    const challanId = parseInt(req.params.id, 10);
    const dcRes = await executeQuery(`SELECT * FROM dbo.DeliveryChallans WHERE ChallanId = @Id`, [{ name: 'Id', type: sql.Int, value: challanId }]);
    const dc = dcRes.recordset[0];
    if (!dc) throw new ApiError(404, 'Delivery Challan not found');
    const itemsRes = await executeQuery(`SELECT * FROM dbo.DeliveryChallanItems WHERE ChallanId = @Id ORDER BY SerialNo`, [{ name: 'Id', type: sql.Int, value: challanId }]);
    const items = itemsRes.recordset;

    const doc = new PDFDocument({ size: 'A4', margin: 40 });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${dc.ChallanNumber}.pdf"`);
    doc.pipe(res);

    const logoPath = path.join(__dirname, '..', '..', 'frontend', 'src', 'assets', 'logo.png');
    if (fs.existsSync(logoPath)) {
      doc.image(logoPath, 40, 36, { height: 42 });
    }
    doc.fontSize(18).fillColor('#0f2942').text('SBM GROUP OF COMPANIES', 150, 38, { align: 'left' });
    doc.fontSize(9.5).fillColor('#475569').text('Saltpan & Marine Gypsum Operations • Tuticorin, Tamil Nadu', 150, 60);
    doc.fontSize(13).fillColor('#b91c1c').text('DELIVERY CHALLAN', 400, 42, { align: 'right', width: 155 });

    doc.moveTo(40, 92).lineTo(555, 92).strokeColor('#cbd5e1').stroke();

    // Header Details
    doc.fontSize(10).fillColor('#0f172a');
    doc.text(`Challan No: ${dc.ChallanNumber}`, 40, 104);
    doc.text(`Date: ${String(dc.ChallanDate).slice(0, 10)}`, 400, 104, { align: 'right', width: 155 });
    doc.text(`Customer: ${dc.CustomerName}`, 40, 122);
    doc.text(`PO Ref: ${dc.CustomerPoRef || '—'}`, 400, 122, { align: 'right', width: 155 });
    doc.text(`Address: ${dc.CustomerAddress || '—'}`, 40, 140, { width: 340 });
    doc.text(`Status: ${dc.Status}`, 400, 140, { align: 'right', width: 155 });

    // Table Header
    let y = 185;
    doc.rect(40, y, 515, 26).fill('#0f2942');
    doc.fillColor('#ffffff').fontSize(9.5);
    doc.text('S.No', 50, y + 8, { width: 40 });
    doc.text('Product Name', 100, y + 8, { width: 205 });
    doc.text('Qty (MT)', 315, y + 8, { width: 75, align: 'right' });
    doc.text('Rate (Rs/MT)', 400, y + 8, { width: 70, align: 'right' });
    doc.text('Cost Total', 480, y + 8, { width: 67, align: 'right' });

    y += 30;
    doc.fillColor('#0f172a').fontSize(9.5);
    for (const it of items) {
      doc.text(String(it.SerialNo), 50, y + 6, { width: 40 });
      doc.text(it.ProductName, 100, y + 6, { width: 205 });
      doc.text(Number(it.QuantityMT).toFixed(3), 315, y + 6, { width: 75, align: 'right' });
      doc.text(Number(it.RatePerMT).toFixed(2), 400, y + 6, { width: 70, align: 'right' });
      doc.text(Number(it.TotalCost).toFixed(2), 480, y + 6, { width: 67, align: 'right' });
      y += 28;
      doc.moveTo(40, y).lineTo(555, y).strokeColor('#e2e8f0').stroke();
    }

    // Totals
    y += 8;
    doc.rect(40, y, 515, 24).fill('#f1f5f9');
    doc.fillColor('#0f172a').fontSize(10);
    doc.text('TOTAL', 95, y + 7, { width: 220 });
    doc.text(`${Number(dc.TotalQuantityMT).toFixed(3)} MT`, 320, y + 7, { width: 75, align: 'right' });
    doc.text(`Rs. ${Number(dc.TotalCost).toFixed(2)}`, 450, y + 7, { width: 97, align: 'right' });

    if (dc.Remarks) {
      y += 40;
      doc.fontSize(9.5).fillColor('#334155').text(`Remarks: ${dc.Remarks}`, 40, y, { width: 515 });
    }

    // Signatures
    const sigY = Math.max(y + 90, 680);
    doc.moveTo(40, sigY).lineTo(200, sigY).strokeColor('#64748b').stroke();
    doc.fontSize(9.5).fillColor('#0f172a').text(`Prepared By: ${dc.PreparedByName || '—'}`, 40, sigY + 6, { width: 160, align: 'center' });

    doc.moveTo(395, sigY).lineTo(555, sigY).strokeColor('#64748b').stroke();
    doc.text('Received By (Signature)', 395, sigY + 6, { width: 160, align: 'center' });

    doc.end();
  } catch (err) {
    next(err);
  }
}

// ── LORRY ENTRIES (under Expenses) ────────────────────────────
async function listLorryEntries(req, res, next) {
  try {
    await ensureTradeSchema();
    const r = await executeQuery(`
      SELECT l.*, u.FullName AS CreatedByName
      FROM dbo.LorryEntries l
      LEFT JOIN dbo.Users u ON u.UserId = l.CreatedBy
      ORDER BY l.EntryDate DESC, l.LorryEntryId DESC
    `);
    res.json({ success: true, data: r.recordset });
  } catch (err) {
    next(err);
  }
}

async function createLorryEntry(req, res, next) {
  try {
    await ensureTradeSchema();
    const { entryDate, customerId, customerName, unloadingPoint, lorryInCount, lorryOutCount, totalQuantityMT, lorryDetails, remarks } = req.body;
    const custId = customerId ? parseInt(customerId, 10) : null;
    let finalName = String(customerName || '').trim();
    if (!finalName && custId) {
      const cRes = await executeQuery(`SELECT CustomerName FROM dbo.Customers WHERE CustomerId = @Id`, [{ name: 'Id', type: sql.Int, value: custId }]);
      finalName = cRes.recordset[0]?.CustomerName || '';
    }
    if (!finalName) throw new ApiError(400, 'Customer name is required');
    const detailsJson = Array.isArray(lorryDetails) ? JSON.stringify(lorryDetails) : (typeof lorryDetails === 'string' ? lorryDetails : null);

    const r = await executeQuery(
      `INSERT INTO dbo.LorryEntries
         (EntryDate, CustomerId, CustomerName, UnloadingPoint, LorryInCount, LorryOutCount, TotalQuantityMT, LorryDetailsJson, Remarks, CreatedBy)
       OUTPUT INSERTED.*
       VALUES
         (@EntryDate, @CustomerId, @CustomerName, @UnloadingPoint, @LorryInCount, @LorryOutCount, @TotalQuantityMT, @LorryDetailsJson, @Remarks, @CreatedBy)`,
      [
        { name: 'EntryDate', type: sql.Date, value: entryDate || new Date().toISOString().slice(0, 10) },
        { name: 'CustomerId', type: sql.Int, value: custId },
        { name: 'CustomerName', type: sql.NVarChar(150), value: finalName },
        { name: 'UnloadingPoint', type: sql.NVarChar(200), value: unloadingPoint || null },
        { name: 'LorryInCount', type: sql.Int, value: Math.max(0, parseInt(lorryInCount || 0, 10) || 0) },
        { name: 'LorryOutCount', type: sql.Int, value: Math.max(0, parseInt(lorryOutCount || 0, 10) || 0) },
        { name: 'TotalQuantityMT', type: sql.Decimal(14, 3), value: round3(totalQuantityMT || 0) },
        { name: 'LorryDetailsJson', type: sql.NVarChar(sql.MAX), value: detailsJson },
        { name: 'Remarks', type: sql.NVarChar(400), value: remarks || null },
        { name: 'CreatedBy', type: sql.Int, value: req.user.userId },
      ]
    );
    await logAudit({
      userId: req.user.userId,
      username: req.user.username || 'SYSTEM',
      action: 'CREATE',
      module: 'LorryEntries',
      recordId: r.recordset[0].LorryEntryId,
      newValue: r.recordset[0],
      ipAddress: req.clientIp || req.ip,
    });
    res.status(201).json({ success: true, data: r.recordset[0] });
  } catch (err) {
    next(err);
  }
}

async function updateLorryEntry(req, res, next) {
  try {
    await ensureTradeSchema();
    const id = parseInt(req.params.id, 10);
    const { entryDate, customerId, customerName, unloadingPoint, lorryInCount, lorryOutCount, totalQuantityMT, lorryDetails, remarks } = req.body;
    const custId = customerId ? parseInt(customerId, 10) : null;
    let finalName = String(customerName || '').trim();
    if (!finalName && custId) {
      const cRes = await executeQuery(`SELECT CustomerName FROM dbo.Customers WHERE CustomerId = @Id`, [{ name: 'Id', type: sql.Int, value: custId }]);
      finalName = cRes.recordset[0]?.CustomerName || '';
    }
    if (!finalName) throw new ApiError(400, 'Customer name is required');
    const detailsJson = Array.isArray(lorryDetails) ? JSON.stringify(lorryDetails) : (typeof lorryDetails === 'string' ? lorryDetails : null);

    const r = await executeQuery(
      `UPDATE dbo.LorryEntries
       SET EntryDate = @EntryDate,
           CustomerId = @CustomerId,
           CustomerName = @CustomerName,
           UnloadingPoint = @UnloadingPoint,
           LorryInCount = @LorryInCount,
           LorryOutCount = @LorryOutCount,
           TotalQuantityMT = @TotalQuantityMT,
           LorryDetailsJson = @LorryDetailsJson,
           Remarks = @Remarks
       OUTPUT INSERTED.*
       WHERE LorryEntryId = @Id`,
      [
        { name: 'Id', type: sql.Int, value: id },
        { name: 'EntryDate', type: sql.Date, value: entryDate || new Date().toISOString().slice(0, 10) },
        { name: 'CustomerId', type: sql.Int, value: custId },
        { name: 'CustomerName', type: sql.NVarChar(150), value: finalName },
        { name: 'UnloadingPoint', type: sql.NVarChar(200), value: unloadingPoint || null },
        { name: 'LorryInCount', type: sql.Int, value: Math.max(0, parseInt(lorryInCount || 0, 10) || 0) },
        { name: 'LorryOutCount', type: sql.Int, value: Math.max(0, parseInt(lorryOutCount || 0, 10) || 0) },
        { name: 'TotalQuantityMT', type: sql.Decimal(14, 3), value: round3(totalQuantityMT || 0) },
        { name: 'LorryDetailsJson', type: sql.NVarChar(sql.MAX), value: detailsJson },
        { name: 'Remarks', type: sql.NVarChar(400), value: remarks || null },
      ]
    );
    if (!r.recordset[0]) throw new ApiError(404, 'Lorry entry not found');
    res.json({ success: true, data: r.recordset[0] });
  } catch (err) {
    next(err);
  }
}

async function deleteLorryEntry(req, res, next) {
  try {
    await ensureTradeSchema();
    const id = parseInt(req.params.id, 10);
    const r = await executeQuery(`DELETE FROM dbo.LorryEntries OUTPUT DELETED.* WHERE LorryEntryId = @Id`, [{ name: 'Id', type: sql.Int, value: id }]);
    if (!r.recordset[0]) throw new ApiError(404, 'Lorry entry not found');
    res.json({ success: true, message: 'Lorry entry deleted' });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  getNextPoNumber,
  listPurchaseOrders,
  createPurchaseOrder,
  getNextGrnNumber,
  listGrns,
  createGrn,
  updateGrn,
  getNextChallanNumber,
  listDeliveryChallans,
  createDeliveryChallan,
  confirmDeliveryChallan,
  markChallanInvoiced,
  downloadChallanPdf,
  listLorryEntries,
  createLorryEntry,
  updateLorryEntry,
  deleteLorryEntry,
};
