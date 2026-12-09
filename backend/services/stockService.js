const { sql } = require('../config/db');
const ApiError = require('../utils/apiError');
const { createNotification } = require('../utils/notificationHelper');

/**
 * Atomically update Central StockRegister (and optional Pan-wise StockRegister) inside a SQL transaction,
 * append to StockTransactions, prevent negative stock unless configured, and emit low-stock alerts.
 */
async function applyStockMovement({
  transaction,
  productId,
  saltpanId = null,
  transactionType, // PRODUCTION_RECEIPT, GYPSUM_COLLECTION, PURCHASE_RECEIPT, DISPATCH, ADJUSTMENT_IN, ADJUSTMENT_OUT
  quantityMT,
  referenceType = null,
  referenceId = null,
  reason = null,
  idempotencyKey = null,
  userId,
  approvedBy = null,
}) {
  const qty = Number(quantityMT);
  if (!(qty > 0)) {
    throw new ApiError(400, 'Stock movement quantity must be greater than zero');
  }

  // Check if idempotencyKey already processed
  if (idempotencyKey) {
    const dup = await new sql.Request(transaction)
      .input('Key', sql.NVarChar(80), idempotencyKey)
      .query(`SELECT TransactionId FROM dbo.StockTransactions WHERE IdempotencyKey = @Key`);
    if (dup.recordset[0]) {
      return { duplicate: true, transactionId: dup.recordset[0].TransactionId };
    }
  }

  // Verify product exists & stock tracking enabled
  const prodRes = await new sql.Request(transaction)
    .input('ProductId', sql.Int, productId)
    .query(`SELECT ProductId, ProductName, Unit, StockTrackingEnabled, ReorderLevelMT FROM dbo.Products WHERE ProductId = @ProductId`);
  const product = prodRes.recordset[0];
  if (!product) throw new ApiError(404, 'Product not found');
  if (!product.StockTrackingEnabled) return { skipped: true };

  // Check ALLOW_NEGATIVE_STOCK setting
  const setRes = await new sql.Request(transaction)
    .query(`SELECT SettingValue FROM dbo.ReportSettings WHERE SettingKey = 'ALLOW_NEGATIVE_STOCK'`);
  const allowNegative = setRes.recordset[0]?.SettingValue === 'true';

  // Ensure Central StockRegister row exists and lock it with UPDLOCK, HOLDLOCK
  let regRes = await new sql.Request(transaction)
    .input('ProductId', sql.Int, productId)
    .query(`SELECT * FROM dbo.StockRegister WITH (UPDLOCK, HOLDLOCK) WHERE ProductId = @ProductId AND SaltpanId IS NULL`);

  if (!regRes.recordset[0]) {
    await new sql.Request(transaction)
      .input('ProductId', sql.Int, productId)
      .input('UpdatedBy', sql.Int, userId)
      .query(`INSERT INTO dbo.StockRegister (ProductId, SaltpanId, UpdatedBy) VALUES (@ProductId, NULL, @UpdatedBy)`);
    regRes = await new sql.Request(transaction)
      .input('ProductId', sql.Int, productId)
      .query(`SELECT * FROM dbo.StockRegister WITH (UPDLOCK, HOLDLOCK) WHERE ProductId = @ProductId AND SaltpanId IS NULL`);
  }

  const reg = regRes.recordset[0];
  const balanceBefore = Number(reg.ClosingStockMT);

  let prodAdd = 0;
  let purchAdd = 0;
  let dispAdd = 0;
  let adjDelta = 0;
  let delta = 0;

  switch (transactionType) {
    case 'PRODUCTION_RECEIPT':
    case 'GYPSUM_COLLECTION':
      prodAdd = qty;
      delta = qty;
      break;
    case 'PURCHASE_RECEIPT':
      purchAdd = qty;
      delta = qty;
      break;
    case 'DISPATCH':
      dispAdd = qty;
      delta = -qty;
      break;
    case 'ADJUSTMENT_IN':
      adjDelta = -qty; // Formula: Closing = Opening + Prod + Purch - Dispatch - Adjustments => negative adjustment increases stock
      delta = qty;
      break;
    case 'ADJUSTMENT_OUT':
      adjDelta = qty;
      delta = -qty;
      break;
    default:
      throw new ApiError(400, `Unsupported stock transaction type: ${transactionType}`);
  }

  const balanceAfter = Number((balanceBefore + delta).toFixed(3));
  if (balanceAfter < 0 && !allowNegative) {
    throw new ApiError(
      400,
      `Insufficient stock for ${product.ProductName}. Available: ${balanceBefore} ${product.Unit}, requested deduction: ${qty} ${product.Unit}.`
    );
  }

  await new sql.Request(transaction)
    .input('StockId', sql.Int, reg.StockId)
    .input('ProdAdd', sql.Decimal(14, 3), prodAdd)
    .input('PurchAdd', sql.Decimal(14, 3), purchAdd)
    .input('DispAdd', sql.Decimal(14, 3), dispAdd)
    .input('AdjDelta', sql.Decimal(14, 3), adjDelta)
    .input('Closing', sql.Decimal(14, 3), balanceAfter)
    .input('UpdatedBy', sql.Int, userId)
    .query(`
      UPDATE dbo.StockRegister
      SET ProductionReceiptsMT  = ProductionReceiptsMT + @ProdAdd,
          PurchaseReceiptsMT    = PurchaseReceiptsMT + @PurchAdd,
          DispatchOutMT         = DispatchOutMT + @DispAdd,
          ApprovedAdjustmentsMT = ApprovedAdjustmentsMT + @AdjDelta,
          ClosingStockMT        = @Closing,
          LastUpdatedAt         = SYSUTCDATETIME(),
          UpdatedBy             = @UpdatedBy
      WHERE StockId = @StockId
    `);

  // Also maintain pan-wise StockRegister row when saltpanId is provided for inbound production
  if (saltpanId && (transactionType === 'PRODUCTION_RECEIPT' || transactionType === 'GYPSUM_COLLECTION')) {
    let panRegRes = await new sql.Request(transaction)
      .input('ProductId', sql.Int, productId)
      .input('SaltpanId', sql.Int, saltpanId)
      .query(`SELECT * FROM dbo.StockRegister WITH (UPDLOCK, HOLDLOCK) WHERE ProductId = @ProductId AND SaltpanId = @SaltpanId`);
    if (!panRegRes.recordset[0]) {
      await new sql.Request(transaction)
        .input('ProductId', sql.Int, productId)
        .input('SaltpanId', sql.Int, saltpanId)
        .input('UpdatedBy', sql.Int, userId)
        .query(`INSERT INTO dbo.StockRegister (ProductId, SaltpanId, UpdatedBy) VALUES (@ProductId, @SaltpanId, @UpdatedBy)`);
      panRegRes = await new sql.Request(transaction)
        .input('ProductId', sql.Int, productId)
        .input('SaltpanId', sql.Int, saltpanId)
        .query(`SELECT * FROM dbo.StockRegister WITH (UPDLOCK, HOLDLOCK) WHERE ProductId = @ProductId AND SaltpanId = @SaltpanId`);
    }
    const pReg = panRegRes.recordset[0];
    await new sql.Request(transaction)
      .input('StockId', sql.Int, pReg.StockId)
      .input('ProdAdd', sql.Decimal(14, 3), qty)
      .input('UpdatedBy', sql.Int, userId)
      .query(`
        UPDATE dbo.StockRegister
        SET ProductionReceiptsMT = ProductionReceiptsMT + @ProdAdd,
            ClosingStockMT = ClosingStockMT + @ProdAdd,
            LastUpdatedAt = SYSUTCDATETIME(),
            UpdatedBy = @UpdatedBy
        WHERE StockId = @StockId
      `);
  }

  const txRes = await new sql.Request(transaction)
    .input('ProductId', sql.Int, productId)
    .input('SaltpanId', sql.Int, saltpanId)
    .input('TransactionType', sql.NVarChar(30), transactionType)
    .input('QuantityMT', sql.Decimal(14, 3), qty)
    .input('BalanceBeforeMT', sql.Decimal(14, 3), balanceBefore)
    .input('BalanceAfterMT', sql.Decimal(14, 3), balanceAfter)
    .input('ReferenceType', sql.NVarChar(40), referenceType)
    .input('ReferenceId', sql.Int, referenceId)
    .input('Reason', sql.NVarChar(400), reason)
    .input('IdempotencyKey', sql.NVarChar(80), idempotencyKey)
    .input('CreatedBy', sql.Int, userId)
    .input('ApprovedBy', sql.Int, approvedBy)
    .query(`
      INSERT INTO dbo.StockTransactions
        (ProductId, SaltpanId, TransactionType, QuantityMT, BalanceBeforeMT, BalanceAfterMT, ReferenceType, ReferenceId, Reason, IdempotencyKey, CreatedBy, ApprovedBy)
      OUTPUT INSERTED.TransactionId
      VALUES
        (@ProductId, @SaltpanId, @TransactionType, @QuantityMT, @BalanceBeforeMT, @BalanceAfterMT, @ReferenceType, @ReferenceId, @Reason, @IdempotencyKey, @CreatedBy, @ApprovedBy)
    `);

  // Low stock alert check
  if (balanceAfter <= Number(product.ReorderLevelMT)) {
    await createNotification({
      transaction,
      roleTarget: 'MANAGER',
      title: `Low Stock Alert: ${product.ProductName}`,
      message: `${product.ProductName} stock dropped to ${balanceAfter} ${product.Unit} (reorder level: ${product.ReorderLevelMT} ${product.Unit}).`,
      notificationType: 'LOW_STOCK',
      relatedModule: 'StockRegister',
      relatedRecordId: productId,
    });
    await createNotification({
      transaction,
      roleTarget: 'MD',
      title: `Low Stock Alert: ${product.ProductName}`,
      message: `${product.ProductName} stock is ${balanceAfter} ${product.Unit} (below ${product.ReorderLevelMT} ${product.Unit}).`,
      notificationType: 'LOW_STOCK',
      relatedModule: 'StockRegister',
      relatedRecordId: productId,
    });
  }

  return {
    transactionId: txRes.recordset[0].TransactionId,
    balanceBefore,
    balanceAfter,
  };
}

module.exports = { applyStockMovement };
