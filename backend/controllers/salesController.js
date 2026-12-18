const fs = require('fs');
const path = require('path');
const PDFDocument = require('pdfkit');
const { executeQuery, withTransaction, sql } = require('../config/db');
const ApiError = require('../utils/apiError');
const { logAudit } = require('../utils/auditLogger');
const { applyStockMovement } = require('../services/stockService');
const { parsePagination, paginatedResponse } = require('../utils/queryPagination');

const round2 = (n) => Number(Number(n || 0).toFixed(2));
const round3 = (n) => Number(Number(n || 0).toFixed(3));

async function generateNextInvoiceNumber(tx, s, invoiceDate) {
  const year = new Date(invoiceDate || Date.now()).getFullYear();
  const prefix = `INV-${year}-`;
  const r = tx
    ? await new s.Request(tx).input('Prefix', sql.NVarChar(40), `${prefix}%`).query(`
        SELECT InvoiceNumber FROM dbo.SalesInvoices WHERE InvoiceNumber LIKE @Prefix
      `)
    : await executeQuery(`SELECT InvoiceNumber FROM dbo.SalesInvoices WHERE InvoiceNumber LIKE @Prefix`, [
        { name: 'Prefix', type: sql.NVarChar(40), value: `${prefix}%` },
      ]);

  let maxSeq = 0;
  const re = /^INV-\d{4}-(\d+)$/;
  for (const row of r.recordset) {
    const m = String(row.InvoiceNumber || '').match(re);
    if (m) {
      const seq = parseInt(m[1], 10);
      if (seq > maxSeq) maxSeq = seq;
    }
  }
  return `${prefix}${String(maxSeq + 1).padStart(4, '0')}`;
}

async function getNextInvoiceNumber(req, res, next) {
  try {
    const invoiceDate = req.query.invoiceDate || new Date().toISOString().slice(0, 10);
    const invoiceNumber = await generateNextInvoiceNumber(null, sql, invoiceDate);
    res.json({ success: true, data: { invoiceNumber } });
  } catch (err) {
    next(err);
  }
}

async function getCustomerBalance(req, res, next) {
  try {
    const customerId = parseInt(req.params.customerId, 10);
    const [custRes, payRes] = await Promise.all([
      executeQuery(
        `SELECT CustomerId, CustomerCode, CustomerName, GSTIN, Phone, Address, Location,
                OpeningBalance, OutstandingBalance
         FROM dbo.Customers
         WHERE CustomerId = @CustomerId AND IsActive = 1`,
        [{ name: 'CustomerId', type: sql.Int, value: customerId }]
      ),
      executeQuery(
        `SELECT TOP 10 *
         FROM dbo.CustomerPayments
         WHERE CustomerId = @CustomerId
         ORDER BY PaymentId DESC`,
        [{ name: 'CustomerId', type: sql.Int, value: customerId }]
      ),
    ]);
    const customer = custRes.recordset[0];
    if (!customer) throw new ApiError(404, 'Customer not found');
    res.json({
      success: true,
      data: {
        ...customer,
        PreviousBalance: round2(customer.OutstandingBalance),
        recentPayments: payRes.recordset,
      },
    });
  } catch (err) {
    next(err);
  }
}

async function getStockAvailability(req, res, next) {
  try {
    const r = await executeQuery(`
      SELECT p.ProductId, p.ProductCode, p.ProductName, p.Category, p.Unit,
             p.StandardRatePerMT, p.GstRatePct,
             ISNULL(sr.ClosingStockMT, 0) AS AvailableStockMT
      FROM dbo.Products p
      LEFT JOIN dbo.StockRegister sr ON sr.ProductId = p.ProductId AND sr.SaltpanId IS NULL
      WHERE p.IsActive = 1 AND p.Category IN ('SALT', 'GYPSUM')
      ORDER BY p.ProductId
    `);
    res.json({ success: true, data: r.recordset });
  } catch (err) {
    next(err);
  }
}

async function listSalesInvoices(req, res, next) {
  try {
    const { page, limit, offset } = parsePagination(req.query);
    const conds = ['1=1'];
    const params = [
      { name: 'Offset', type: sql.Int, value: offset },
      { name: 'Limit', type: sql.Int, value: limit },
    ];

    if (req.query.customerId) {
      conds.push('si.CustomerId = @CustomerId');
      params.push({ name: 'CustomerId', type: sql.Int, value: parseInt(req.query.customerId, 10) });
    }
    if (req.query.status) {
      conds.push('si.InvoiceStatus = @Status');
      params.push({ name: 'Status', type: sql.NVarChar(30), value: req.query.status.trim() });
    }
    if (req.query.startDate) {
      conds.push('si.InvoiceDate >= @StartDate');
      params.push({ name: 'StartDate', type: sql.Date, value: req.query.startDate });
    }
    if (req.query.endDate) {
      conds.push('si.InvoiceDate <= @EndDate');
      params.push({ name: 'EndDate', type: sql.Date, value: req.query.endDate });
    }
    if (req.query.search) {
      conds.push('(si.InvoiceNumber LIKE @Search OR si.CustomerName LIKE @Search OR ISNULL(si.LorryNumber, \'\') LIKE @Search OR ISNULL(si.SiteName, \'\') LIKE @Search)');
      params.push({ name: 'Search', type: sql.NVarChar(150), value: `%${req.query.search.trim()}%` });
    }

    const whereSql = conds.join(' AND ');
    const [countRes, sumRes, rowsRes] = await Promise.all([
      executeQuery(`SELECT COUNT(*) AS Total FROM dbo.SalesInvoices si WHERE ${whereSql}`, params),
      executeQuery(
        `SELECT
           ISNULL(SUM(CASE WHEN InvoiceStatus <> 'CANCELLED' THEN TotalQuantityMT ELSE 0 END), 0) AS TotalQuantityMT,
           ISNULL(SUM(CASE WHEN InvoiceStatus <> 'CANCELLED' THEN GrandTotal ELSE 0 END), 0) AS TotalGrandTotal,
           ISNULL(SUM(CASE WHEN InvoiceStatus <> 'CANCELLED' THEN (PaidAmount + AdvanceAmount) ELSE 0 END), 0) AS TotalPaidAmount,
           ISNULL(SUM(CASE WHEN InvoiceStatus <> 'CANCELLED' THEN OutstandingBalance ELSE 0 END), 0) AS TotalOutstandingBalance,
           ISNULL(SUM(CASE WHEN InvoiceStatus <> 'CANCELLED' THEN LorryEmptyInCount ELSE 0 END), 0) AS TotalLorryEmptyInCount,
           ISNULL(SUM(CASE WHEN InvoiceStatus <> 'CANCELLED' THEN StockLorryOutCount ELSE 0 END), 0) AS TotalStockLorryOutCount
         FROM dbo.SalesInvoices si WHERE ${whereSql}`,
        params
      ),
      executeQuery(
        `SELECT si.*,
                u.FullName AS CreatedByName,
                (SELECT STRING_AGG(CAST(sii.ProductName + ' (' + CAST(CAST(sii.QuantityMT AS DECIMAL(14,3)) AS NVARCHAR(30)) + ' ' + sii.Unit + ')' AS NVARCHAR(MAX)), ', ')
                 FROM dbo.SalesInvoiceItems sii WHERE sii.SalesInvoiceId = si.SalesInvoiceId) AS ProductDetails
         FROM dbo.SalesInvoices si
         INNER JOIN dbo.Users u ON u.UserId = si.CreatedBy
         WHERE ${whereSql}
         ORDER BY si.InvoiceDate DESC, si.SalesInvoiceId DESC
         OFFSET @Offset ROWS FETCH NEXT @Limit ROWS ONLY`,
        params
      ),
    ]);

    const result = paginatedResponse(rowsRes.recordset, countRes.recordset[0].Total, page, limit);
    result.summary = sumRes.recordset[0];
    res.json(result);
  } catch (err) {
    next(err);
  }
}

async function getSalesInvoiceById(req, res, next) {
  try {
    const id = parseInt(req.params.id, 10);
    const [invRes, itemsRes, payRes] = await Promise.all([
      executeQuery(
        `SELECT si.*, c.CustomerCode, c.Phone AS CustomerPhone, c.Address AS CustomerAddress, c.Location AS CustomerLocation,
                u.FullName AS CreatedByName
         FROM dbo.SalesInvoices si
         INNER JOIN dbo.Customers c ON c.CustomerId = si.CustomerId
         INNER JOIN dbo.Users u ON u.UserId = si.CreatedBy
         WHERE si.SalesInvoiceId = @Id`,
        [{ name: 'Id', type: sql.Int, value: id }]
      ),
      executeQuery(
        `SELECT * FROM dbo.SalesInvoiceItems WHERE SalesInvoiceId = @Id ORDER BY SerialNumber ASC`,
        [{ name: 'Id', type: sql.Int, value: id }]
      ),
      executeQuery(
        `SELECT * FROM dbo.CustomerPayments WHERE SalesInvoiceId = @Id ORDER BY PaymentId ASC`,
        [{ name: 'Id', type: sql.Int, value: id }]
      ),
    ]);
    const invoice = invRes.recordset[0];
    if (!invoice) throw new ApiError(404, 'Sales invoice not found');
    res.json({
      success: true,
      data: {
        ...invoice,
        items: itemsRes.recordset,
        payments: payRes.recordset,
      },
    });
  } catch (err) {
    next(err);
  }
}

async function createSalesInvoice(req, res, next) {
  try {
    const b = req.body;

    const created = await withTransaction(async (tx, s) => {
      if (b.idempotencyKey) {
        const dupKey = await new s.Request(tx)
          .input('Key', s.NVarChar(80), b.idempotencyKey)
          .query(`SELECT * FROM dbo.SalesInvoices WHERE IdempotencyKey = @Key`);
        if (dupKey.recordset[0]) return dupKey.recordset[0];
      }

      const custRes = await new s.Request(tx)
        .input('CustomerId', s.Int, b.customerId)
        .query(`
          SELECT * FROM dbo.Customers WITH (UPDLOCK, HOLDLOCK)
          WHERE CustomerId = @CustomerId AND IsActive = 1
        `);
      const customer = custRes.recordset[0];
      if (!customer) throw new ApiError(404, 'Selected customer not found or inactive');

      // Validate products & aggregate quantities per product for atomic stock verification
      const prodIds = [...new Set(b.items.map((it) => Number(it.productId)))];
      const prodRowsRes = await new s.Request(tx).query(`
        SELECT p.ProductId, p.ProductCode, p.ProductName, p.Category, p.Unit,
               p.StandardRatePerMT, p.GstRatePct,
               ISNULL(sr.ClosingStockMT, 0) AS AvailableStockMT
        FROM dbo.Products p
        LEFT JOIN dbo.StockRegister sr ON sr.ProductId = p.ProductId AND sr.SaltpanId IS NULL
        WHERE p.IsActive = 1 AND p.ProductId IN (${prodIds.join(',')})
      `);
      const prodMap = Object.fromEntries(prodRowsRes.recordset.map((p) => [p.ProductId, p]));

      const qtyByProduct = {};
      for (const it of b.items) {
        const p = prodMap[Number(it.productId)];
        if (!p) throw new ApiError(404, `Product ID ${it.productId} not found or inactive`);
        qtyByProduct[p.ProductId] = round3((qtyByProduct[p.ProductId] || 0) + Number(it.quantityMT));
      }

      for (const [pid, requiredQty] of Object.entries(qtyByProduct)) {
        const prod = prodMap[Number(pid)];
        if (Number(prod.AvailableStockMT) < requiredQty) {
          throw new ApiError(
            400,
            `Insufficient stock for ${prod.ProductName}: requested ${requiredQty} ${prod.Unit}, available ${round3(prod.AvailableStockMT)} ${prod.Unit}`
          );
        }
      }

      // Compute line items & invoice totals authoritatively
      let totalProductAmount = 0;
      let totalQuantityMT = 0;
      let rawItemGst = 0;
      const computedItems = b.items.map((it, idx) => {
        const prod = prodMap[Number(it.productId)];
        const qty = round3(it.quantityMT);
        const rate = round2(it.sellingRate);
        const amount = round2(qty * rate);
        const gstPct = round2(prod.GstRatePct || 0);
        const gstAmt = round2((amount * gstPct) / 100);
        totalProductAmount = round2(totalProductAmount + amount);
        totalQuantityMT = round3(totalQuantityMT + qty);
        rawItemGst = round2(rawItemGst + gstAmt);
        return {
          serialNumber: idx + 1,
          siteId: it.siteId || null,
          siteName: it.siteName.trim(),
          productId: prod.ProductId,
          productCode: prod.ProductCode,
          productName: prod.ProductName,
          unit: prod.Unit || 'MT',
          quantityMT: qty,
          sellingRate: rate,
          productAmount: amount,
          gstRatePct: gstPct,
          gstAmount: gstAmt,
          lineTotal: round2(amount + gstAmt),
        };
      });

      const freight = round2(b.freightCharges || 0);
      const loading = round2(b.loadingCharges || 0);
      const discount = round2(b.discountAmount || 0);
      const preDiscount = round2(totalProductAmount + freight + loading);
      if (discount > preDiscount) {
        throw new ApiError(400, 'Discount amount cannot exceed Product + Freight + Loading charges');
      }

      // Apply discount proportionally before GST if product GST is configured
      const discountFactor = totalProductAmount > 0
        ? Math.max(0, (totalProductAmount - Math.min(discount, totalProductAmount)) / totalProductAmount)
        : 1;
      const gstAmount = round2(rawItemGst * discountFactor);
      const taxableAmount = round2(Math.max(0, preDiscount - discount));
      const grandTotal = round2(taxableAmount + gstAmount);

      const previousBalance = round2(customer.OutstandingBalance || 0);
      const advanceAmount = round2(b.advanceAmount || 0);
      const paidAmount = round2(b.paidAmount || 0);
      const outstandingBalance = round2(previousBalance + grandTotal - advanceAmount - paidAmount);

      let invoiceStatus = 'CONFIRMED';
      if (outstandingBalance <= 0) invoiceStatus = 'PAID';
      else if (advanceAmount + paidAmount > 0) invoiceStatus = 'PARTIAL';
      else if (grandTotal > 0) invoiceStatus = 'CREDIT';

      const invoiceNumber = await generateNextInvoiceNumber(tx, s, b.invoiceDate);
      const primarySiteName = (b.siteName && b.siteName.trim()) || computedItems[0].siteName;
      const effectiveGstin = (b.customerGSTIN && b.customerGSTIN.trim()) || customer.GSTIN || null;

      const invRes = await new s.Request(tx)
        .input('InvoiceNumber', s.NVarChar(40), invoiceNumber)
        .input('InvoiceDate', s.Date, b.invoiceDate)
        .input('CustomerId', s.Int, customer.CustomerId)
        .input('CustomerName', s.NVarChar(150), customer.CustomerName)
        .input('CustomerGSTIN', s.NVarChar(30), effectiveGstin)
        .input('SiteName', s.NVarChar(150), primarySiteName)
        .input('CashBankAccount', s.NVarChar(120), b.cashBankAccount || null)
        .input('SalesAccount', s.NVarChar(120), b.salesAccount || null)
        .input('PaymentMode', s.NVarChar(20), b.paymentMode || 'CASH')
        .input('LorryNumber', s.NVarChar(40), b.lorryNumber || null)
        .input('DriverContact', s.NVarChar(30), b.driverContact || null)
        .input('LorrySet', s.NVarChar(60), b.lorrySet || null)
        .input('LorryEmptyInCount', s.Int, Number(b.lorryEmptyInCount || 0))
        .input('StockLorryOutCount', s.Int, Number(b.stockLorryOutCount || 0))
        .input('UnloadingPoint', s.NVarChar(200), b.unloadingPoint || null)
        .input('FreightCharges', s.Decimal(14, 2), freight)
        .input('LoadingCharges', s.Decimal(14, 2), loading)
        .input('TotalProductAmount', s.Decimal(16, 2), totalProductAmount)
        .input('DiscountAmount', s.Decimal(14, 2), discount)
        .input('TaxableAmount', s.Decimal(16, 2), taxableAmount)
        .input('GstAmount', s.Decimal(14, 2), gstAmount)
        .input('NetAmount', s.Decimal(16, 2), grandTotal)
        .input('GrandTotal', s.Decimal(16, 2), grandTotal)
        .input('PreviousBalance', s.Decimal(16, 2), previousBalance)
        .input('HidePrevBalanceInBill', s.Bit, b.hidePrevBalanceInBill ? 1 : 0)
        .input('AdvanceAmount', s.Decimal(16, 2), advanceAmount)
        .input('PaidAmount', s.Decimal(16, 2), paidAmount)
        .input('OutstandingBalance', s.Decimal(16, 2), outstandingBalance)
        .input('TotalQuantityMT', s.Decimal(14, 3), totalQuantityMT)
        .input('InvoiceStatus', s.NVarChar(30), invoiceStatus)
        .input('Remarks', s.NVarChar(500), b.remarks || null)
        .input('IdempotencyKey', s.NVarChar(80), b.idempotencyKey || null)
        .input('CreatedBy', s.Int, req.user.userId)
        .query(`
          INSERT INTO dbo.SalesInvoices
            (InvoiceNumber, InvoiceDate, CustomerId, CustomerName, CustomerGSTIN, SiteName,
             CashBankAccount, SalesAccount, PaymentMode,
             LorryNumber, DriverContact, LorrySet, LorryEmptyInCount, StockLorryOutCount, UnloadingPoint,
             FreightCharges, LoadingCharges, TotalProductAmount, DiscountAmount,
             TaxableAmount, GstAmount, NetAmount, GrandTotal,
             PreviousBalance, HidePrevBalanceInBill, AdvanceAmount, PaidAmount, OutstandingBalance,
             TotalQuantityMT, InvoiceStatus, Remarks, IdempotencyKey, CreatedBy)
          OUTPUT INSERTED.*
          VALUES
            (@InvoiceNumber, @InvoiceDate, @CustomerId, @CustomerName, @CustomerGSTIN, @SiteName,
             @CashBankAccount, @SalesAccount, @PaymentMode,
             @LorryNumber, @DriverContact, @LorrySet, @LorryEmptyInCount, @StockLorryOutCount, @UnloadingPoint,
             @FreightCharges, @LoadingCharges, @TotalProductAmount, @DiscountAmount,
             @TaxableAmount, @GstAmount, @NetAmount, @GrandTotal,
             @PreviousBalance, @HidePrevBalanceInBill, @AdvanceAmount, @PaidAmount, @OutstandingBalance,
             @TotalQuantityMT, @InvoiceStatus, @Remarks, @IdempotencyKey, @CreatedBy)
        `);
      const invoice = invRes.recordset[0];

      // Insert line items
      for (const it of computedItems) {
        await new s.Request(tx)
          .input('SalesInvoiceId', s.Int, invoice.SalesInvoiceId)
          .input('SerialNumber', s.Int, it.serialNumber)
          .input('SiteId', s.Int, it.siteId)
          .input('SiteName', s.NVarChar(150), it.siteName)
          .input('ProductId', s.Int, it.productId)
          .input('ProductCode', s.NVarChar(30), it.productCode)
          .input('ProductName', s.NVarChar(120), it.productName)
          .input('Unit', s.NVarChar(20), it.unit)
          .input('QuantityMT', s.Decimal(14, 3), it.quantityMT)
          .input('SellingRate', s.Decimal(14, 2), it.sellingRate)
          .input('ProductAmount', s.Decimal(16, 2), it.productAmount)
          .input('GstRatePct', s.Decimal(5, 2), it.gstRatePct)
          .input('GstAmount', s.Decimal(14, 2), it.gstAmount)
          .input('LineTotal', s.Decimal(16, 2), it.lineTotal)
          .query(`
            INSERT INTO dbo.SalesInvoiceItems
              (SalesInvoiceId, SerialNumber, SiteId, SiteName, ProductId, ProductCode, ProductName, Unit,
               QuantityMT, SellingRate, ProductAmount, GstRatePct, GstAmount, LineTotal)
            VALUES
              (@SalesInvoiceId, @SerialNumber, @SiteId, @SiteName, @ProductId, @ProductCode, @ProductName, @Unit,
               @QuantityMT, @SellingRate, @ProductAmount, @GstRatePct, @GstAmount, @LineTotal)
          `);
      }

      // Deduct stock atomically per product
      for (const [pid, soldQty] of Object.entries(qtyByProduct)) {
        await applyStockMovement({
          transaction: tx,
          productId: Number(pid),
          saltpanId: null,
          transactionType: 'DISPATCH',
          quantityMT: soldQty,
          referenceType: 'SalesInvoices',
          referenceId: invoice.SalesInvoiceId,
          reason: `Sales Invoice ${invoiceNumber} — ${customer.CustomerName}`,
          userId: req.user.userId,
          approvedBy: req.user.userId,
        });
      }

      // Update Customer Balance & GSTIN + record ledger entries
      await new s.Request(tx)
        .input('CustomerId', s.Int, customer.CustomerId)
        .input('OutstandingBalance', s.Decimal(16, 2), outstandingBalance)
        .input('GSTIN', s.NVarChar(30), effectiveGstin)
        .query(`
          UPDATE dbo.Customers
          SET OutstandingBalance = @OutstandingBalance,
              GSTIN = ISNULL(@GSTIN, GSTIN),
              UpdatedAt = SYSUTCDATETIME()
          WHERE CustomerId = @CustomerId
        `);

      let runningBal = round2(previousBalance + grandTotal);
      await new s.Request(tx)
        .input('CustomerId', s.Int, customer.CustomerId)
        .input('SalesInvoiceId', s.Int, invoice.SalesInvoiceId)
        .input('TxDate', s.Date, b.invoiceDate)
        .input('EntryType', s.NVarChar(30), 'INVOICE_BILL')
        .input('PaymentMode', s.NVarChar(20), b.paymentMode || 'CASH')
        .input('CashBankAccount', s.NVarChar(120), b.salesAccount || null)
        .input('DebitAmount', s.Decimal(16, 2), grandTotal)
        .input('CreditAmount', s.Decimal(16, 2), 0)
        .input('BalanceAfter', s.Decimal(16, 2), runningBal)
        .input('ReferenceNumber', s.NVarChar(80), invoiceNumber)
        .input('Remarks', s.NVarChar(400), `Sales Invoice ${invoiceNumber}`)
        .input('CreatedBy', s.Int, req.user.userId)
        .query(`
          INSERT INTO dbo.CustomerPayments
            (CustomerId, SalesInvoiceId, TransactionDate, EntryType, PaymentMode, CashBankAccount,
             DebitAmount, CreditAmount, BalanceAfter, ReferenceNumber, Remarks, CreatedBy)
          VALUES
            (@CustomerId, @SalesInvoiceId, @TxDate, @EntryType, @PaymentMode, @CashBankAccount,
             @DebitAmount, @CreditAmount, @BalanceAfter, @ReferenceNumber, @Remarks, @CreatedBy)
        `);

      if (advanceAmount > 0 || paidAmount > 0) {
        const creditTotal = round2(advanceAmount + paidAmount);
        runningBal = round2(runningBal - creditTotal);
        await new s.Request(tx)
          .input('CustomerId', s.Int, customer.CustomerId)
          .input('SalesInvoiceId', s.Int, invoice.SalesInvoiceId)
          .input('TxDate', s.Date, b.invoiceDate)
          .input('EntryType', s.NVarChar(30), 'PAYMENT')
          .input('PaymentMode', s.NVarChar(20), b.paymentMode || 'CASH')
          .input('CashBankAccount', s.NVarChar(120), b.cashBankAccount || null)
          .input('DebitAmount', s.Decimal(16, 2), 0)
          .input('CreditAmount', s.Decimal(16, 2), creditTotal)
          .input('BalanceAfter', s.Decimal(16, 2), runningBal)
          .input('ReferenceNumber', s.NVarChar(80), invoiceNumber)
          .input('Remarks', s.NVarChar(400), `Advance: ${advanceAmount}, Paid: ${paidAmount}`)
          .input('CreatedBy', s.Int, req.user.userId)
          .query(`
            INSERT INTO dbo.CustomerPayments
              (CustomerId, SalesInvoiceId, TransactionDate, EntryType, PaymentMode, CashBankAccount,
               DebitAmount, CreditAmount, BalanceAfter, ReferenceNumber, Remarks, CreatedBy)
            VALUES
              (@CustomerId, @SalesInvoiceId, @TxDate, @EntryType, @PaymentMode, @CashBankAccount,
               @DebitAmount, @CreditAmount, @BalanceAfter, @ReferenceNumber, @Remarks, @CreatedBy)
          `);
      }

      await logAudit({
        transaction: tx,
        userId: req.user.userId,
        username: req.user.username,
        action: 'CREATE',
        module: 'SalesInvoices',
        recordId: invoice.SalesInvoiceId,
        newValue: { invoice, items: computedItems },
        ipAddress: req.clientIp,
      });

      return { ...invoice, items: computedItems };
    });

    res.status(201).json({ success: true, data: created });
  } catch (err) {
    next(err);
  }
}

async function cancelSalesInvoice(req, res, next) {
  try {
    const id = parseInt(req.params.id, 10);
    const reason = (req.body?.reason || 'Sales invoice cancelled').trim();

    const updated = await withTransaction(async (tx, s) => {
      const invRes = await new s.Request(tx)
        .input('Id', s.Int, id)
        .query(`SELECT * FROM dbo.SalesInvoices WITH (UPDLOCK) WHERE SalesInvoiceId = @Id`);
      const prev = invRes.recordset[0];
      if (!prev) throw new ApiError(404, 'Sales invoice not found');
      if (prev.InvoiceStatus === 'CANCELLED') {
        throw new ApiError(400, 'Invoice is already cancelled');
      }

      const itemsRes = await new s.Request(tx)
        .input('Id', s.Int, id)
        .query(`SELECT ProductId, SUM(QuantityMT) AS QtyMT FROM dbo.SalesInvoiceItems WHERE SalesInvoiceId = @Id GROUP BY ProductId`);

      for (const row of itemsRes.recordset) {
        await applyStockMovement({
          transaction: tx,
          productId: row.ProductId,
          saltpanId: null,
          transactionType: 'ADJUSTMENT_IN',
          quantityMT: Number(row.QtyMT),
          referenceType: 'SalesInvoices',
          referenceId: id,
          reason: `Reversal of cancelled invoice ${prev.InvoiceNumber}: ${reason}`,
          userId: req.user.userId,
          approvedBy: req.user.userId,
        });
      }

      const custRes = await new s.Request(tx)
        .input('CustomerId', s.Int, prev.CustomerId)
        .query(`SELECT OutstandingBalance FROM dbo.Customers WITH (UPDLOCK) WHERE CustomerId = @CustomerId`);
      const currentBal = round2(custRes.recordset[0]?.OutstandingBalance || 0);
      const netInvoiceImpact = round2(Number(prev.GrandTotal || 0) - Number(prev.AdvanceAmount || 0) - Number(prev.PaidAmount || 0));
      const revertedBal = round2(currentBal - netInvoiceImpact);

      await new s.Request(tx)
        .input('CustomerId', s.Int, prev.CustomerId)
        .input('Bal', s.Decimal(16, 2), revertedBal)
        .query(`UPDATE dbo.Customers SET OutstandingBalance = @Bal, UpdatedAt = SYSUTCDATETIME() WHERE CustomerId = @CustomerId`);

      await new s.Request(tx)
        .input('CustomerId', s.Int, prev.CustomerId)
        .input('SalesInvoiceId', s.Int, id)
        .input('TxDate', s.Date, new Date().toISOString().slice(0, 10))
        .input('Debit', s.Decimal(16, 2), netInvoiceImpact < 0 ? Math.abs(netInvoiceImpact) : 0)
        .input('Credit', s.Decimal(16, 2), netInvoiceImpact > 0 ? netInvoiceImpact : 0)
        .input('BalAfter', s.Decimal(16, 2), revertedBal)
        .input('Ref', s.NVarChar(80), prev.InvoiceNumber)
        .input('Remarks', s.NVarChar(400), `Cancelled: ${reason}`)
        .input('ByUser', s.Int, req.user.userId)
        .query(`
          INSERT INTO dbo.CustomerPayments
            (CustomerId, SalesInvoiceId, TransactionDate, EntryType, DebitAmount, CreditAmount, BalanceAfter, ReferenceNumber, Remarks, CreatedBy)
          VALUES
            (@CustomerId, @SalesInvoiceId, @TxDate, 'INVOICE_CANCEL', @Debit, @Credit, @BalAfter, @Ref, @Remarks, @ByUser)
        `);

      const updRes = await new s.Request(tx)
        .input('Id', s.Int, id)
        .input('ByUser', s.Int, req.user.userId)
        .query(`
          UPDATE dbo.SalesInvoices
          SET InvoiceStatus = 'CANCELLED', UpdatedBy = @ByUser, UpdatedAt = SYSUTCDATETIME()
          OUTPUT INSERTED.*
          WHERE SalesInvoiceId = @Id
        `);

      await logAudit({
        transaction: tx,
        userId: req.user.userId,
        username: req.user.username,
        action: 'UPDATE',
        module: 'SalesInvoices',
        recordId: id,
        previousValue: prev,
        newValue: updRes.recordset[0],
        changeReason: reason,
        ipAddress: req.clientIp,
      });

      return updRes.recordset[0];
    });

    res.json({ success: true, data: updated, message: 'Sales invoice cancelled, stock and balance restored' });
  } catch (err) {
    next(err);
  }
}

async function getSalesInvoicePdf(req, res, next) {
  try {
    const id = parseInt(req.params.id, 10);
    const [invRes, itemsRes] = await Promise.all([
      executeQuery(
        `SELECT si.*, c.CustomerCode, c.Phone AS CustomerPhone, c.Address AS CustomerAddress, c.Location AS CustomerLocation,
                u.FullName AS CreatedByName
         FROM dbo.SalesInvoices si
         INNER JOIN dbo.Customers c ON c.CustomerId = si.CustomerId
         INNER JOIN dbo.Users u ON u.UserId = si.CreatedBy
         WHERE si.SalesInvoiceId = @Id`,
        [{ name: 'Id', type: sql.Int, value: id }]
      ),
      executeQuery(
        `SELECT * FROM dbo.SalesInvoiceItems WHERE SalesInvoiceId = @Id ORDER BY SerialNumber ASC`,
        [{ name: 'Id', type: sql.Int, value: id }]
      ),
    ]);
    const inv = invRes.recordset[0];
    if (!inv) throw new ApiError(404, 'Sales invoice not found');
    const items = itemsRes.recordset;

    const fmtMoney = (v) => `INR ${Number(v || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    const fmtDate = (d) => (d ? new Date(d).toISOString().slice(0, 10) : '-');

    const doc = new PDFDocument({ size: 'A4', margin: 36 });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    const bufferPromise = new Promise((resolve, reject) => {
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);
    });

    // Logo & Organization Header
    const logoPath = path.resolve(__dirname, '../../frontend/src/assets/logo.png');
    if (fs.existsSync(logoPath)) {
      try {
        doc.image(logoPath, 36, 30, { width: 70 });
      } catch { /* ignore invalid image */ }
    }
    doc.fontSize(16).fillColor('#0F2942').text('SBM SALTPAN ORGANIZATION', 118, 34);
    doc.fontSize(9.5).fillColor('#475569').text('Solar Salt & Marine Gypsum Production — Thoothukudi, Tamil Nadu', 118, 54);
    doc.fontSize(13).fillColor('#991B1B').text('TAX / SALES INVOICE', 400, 34, { align: 'right', width: 158 });
    doc.fontSize(9).fillColor('#0F172A')
      .text(`Invoice #: ${inv.InvoiceNumber}`, 400, 52, { align: 'right', width: 158 })
      .text(`Date: ${fmtDate(inv.InvoiceDate)}`, 400, 64, { align: 'right', width: 158 })
      .text(`Status: ${inv.InvoiceStatus}`, 400, 76, { align: 'right', width: 158 });

    doc.moveTo(36, 94).lineTo(558, 94).strokeColor('#CBD5E1').stroke();

    // Customer & Accounts Block
    let y = 104;
    doc.fontSize(9.5).fillColor('#0F2942').text('BILL TO (CUSTOMER):', 36, y);
    doc.fontSize(9).fillColor('#0F172A')
      .text(`${inv.CustomerName} (${inv.CustomerCode || '-'})`, 36, y + 14)
      .text(`GSTIN: ${inv.CustomerGSTIN || 'N/A'}`, 36, y + 27)
      .text(`Location / Address: ${inv.CustomerAddress ? `${inv.CustomerAddress}, ` : ''}${inv.CustomerLocation || '-'}${inv.CustomerPhone ? ` · Ph: ${inv.CustomerPhone}` : ''}`, 36, y + 40, { width: 270 });

    doc.fontSize(9.5).fillColor('#0F2942').text('BILLING & TRANSPORT:', 320, y);
    doc.fontSize(9).fillColor('#0F172A')
      .text(`Cash/Bank A/c: ${inv.CashBankAccount || '-'} · Mode: ${inv.PaymentMode}`, 320, y + 14, { width: 238 })
      .text(`Sales A/c: ${inv.SalesAccount || '-'}`, 320, y + 27, { width: 238 })
      .text(`Lorry: ${inv.LorryNumber || '-'} · Driver Ph: ${inv.DriverContact || '-'} · Set: ${inv.LorrySet || '-'}`, 320, y + 40, { width: 238 })
      .text(`Empty In: ${inv.LorryEmptyInCount ?? 0} · Stock Out: ${inv.StockLorryOutCount ?? 0} · Unload: ${inv.UnloadingPoint || '-'}`, 320, y + 53, { width: 238 });

    // Product Table
    y = 180;
    const cols = [
      { label: 'Sr', x: 36, w: 24 },
      { label: 'Site Name', x: 60, w: 108 },
      { label: 'Code', x: 168, w: 62 },
      { label: 'Product', x: 230, w: 100 },
      { label: 'Qty (MT)', x: 330, w: 55, align: 'right' },
      { label: 'Rate/MT', x: 385, w: 68, align: 'right' },
      { label: 'GST', x: 453, w: 40, align: 'right' },
      { label: 'Total', x: 493, w: 65, align: 'right' },
    ];
    doc.rect(36, y, 522, 20).fill('#0F2942');
    doc.fillColor('#FFFFFF').fontSize(8.5);
    cols.forEach((c) => doc.text(c.label, c.x + 2, y + 6, { width: c.w - 4, align: c.align || 'left' }));
    y += 22;

    doc.fillColor('#0F172A').fontSize(8.5);
    items.forEach((it, i) => {
      if (i % 2 === 1) doc.rect(36, y - 2, 522, 18).fill('#F8FAFC');
      doc.fillColor('#0F172A');
      doc.text(String(it.SerialNumber), cols[0].x + 2, y + 2, { width: cols[0].w - 4 });
      doc.text(String(it.SiteName || '-'), cols[1].x + 2, y + 2, { width: cols[1].w - 4 });
      doc.text(String(it.ProductCode || '-'), cols[2].x + 2, y + 2, { width: cols[2].w - 4 });
      doc.text(String(it.ProductName || '-'), cols[3].x + 2, y + 2, { width: cols[3].w - 4 });
      doc.text(Number(it.QuantityMT).toFixed(3), cols[4].x + 2, y + 2, { width: cols[4].w - 4, align: 'right' });
      doc.text(Number(it.SellingRate).toFixed(2), cols[5].x + 2, y + 2, { width: cols[5].w - 4, align: 'right' });
      doc.text(`${Number(it.GstRatePct || 0)}%`, cols[6].x + 2, y + 2, { width: cols[6].w - 4, align: 'right' });
      doc.text(Number(it.LineTotal).toFixed(2), cols[7].x + 2, y + 2, { width: cols[7].w - 4, align: 'right' });
      y += 18;
    });

    doc.moveTo(36, y + 4).lineTo(558, y + 4).strokeColor('#CBD5E1').stroke();

    // Summary Box (Right) & Remarks (Left)
    y += 14;
    if (inv.Remarks) {
      doc.fontSize(8.5).fillColor('#475569').text(`Remarks: ${inv.Remarks}`, 36, y, { width: 260 });
    }

    const summaryLines = [
      ['Total Product Amount', fmtMoney(inv.TotalProductAmount)],
      ['Freight Charges', fmtMoney(inv.FreightCharges)],
      ['Loading Charges', fmtMoney(inv.LoadingCharges)],
      ['Discount', `- ${fmtMoney(inv.DiscountAmount)}`],
      ['GST Amount', fmtMoney(inv.GstAmount)],
      ['Grand Total / Net Amount', fmtMoney(inv.GrandTotal)],
    ];
    if (!inv.HidePrevBalanceInBill) {
      summaryLines.push(['Previous Balance', fmtMoney(inv.PreviousBalance)]);
    }
    summaryLines.push(['Advance Amount', fmtMoney(inv.AdvanceAmount)]);
    summaryLines.push(['Paid Amount', fmtMoney(inv.PaidAmount)]);
    summaryLines.push(['Outstanding Balance', fmtMoney(inv.OutstandingBalance)]);

    summaryLines.forEach(([label, val], idx) => {
      const isHighlight = label.includes('Grand Total') || label.includes('Outstanding');
      doc.fontSize(isHighlight ? 9.5 : 8.5)
        .fillColor(isHighlight ? '#0F2942' : '#334155')
        .text(label, 315, y, { width: 135 })
        .text(val, 450, y, { width: 108, align: 'right' });
      y += isHighlight ? 16 : 14;
    });

    // Signatures
    y = Math.max(y + 28, 690);
    doc.fontSize(8.5).fillColor('#475569')
      .text(`Prepared By: ${inv.CreatedByName || 'Office Staff'}`, 36, y)
      .text('Receiver / Customer Signature', 230, y)
      .text('Authorized Signatory (SBM Group)', 400, y, { align: 'right', width: 158 });

    doc.end();
    const buf = await bufferPromise;
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${inv.InvoiceNumber}.pdf"`);
    res.send(buf);
  } catch (err) {
    next(err);
  }
}

module.exports = {
  getNextInvoiceNumber,
  getCustomerBalance,
  getStockAvailability,
  listSalesInvoices,
  getSalesInvoiceById,
  createSalesInvoice,
  cancelSalesInvoice,
  getSalesInvoicePdf,
};
