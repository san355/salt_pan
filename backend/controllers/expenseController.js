const { executeQuery, withTransaction, sql } = require('../config/db');
const { logAudit } = require('../utils/auditLogger');
const { createNotification } = require('../utils/notificationHelper');
const { parsePagination, paginatedResponse } = require('../utils/queryPagination');

async function listExpenseCategories(req, res, next) {
  try {
    const r = await executeQuery(`SELECT * FROM dbo.ExpenseCategories WHERE IsActive = 1 ORDER BY CategoryId`);
    res.json({ success: true, data: r.recordset });
  } catch (err) {
    next(err);
  }
}

async function listExpenses(req, res, next) {
  try {
    const { page, limit, offset } = parsePagination(req.query);
    const conds = ['1=1'];
    const params = [
      { name: 'Offset', type: sql.Int, value: offset },
      { name: 'Limit', type: sql.Int, value: limit },
    ];
    if (req.query.categoryId) {
      conds.push('er.CategoryId = @CategoryId');
      params.push({ name: 'CategoryId', type: sql.Int, value: parseInt(req.query.categoryId, 10) });
    }
    if (req.query.saltpanId) {
      conds.push('er.SaltpanId = @SaltpanId');
      params.push({ name: 'SaltpanId', type: sql.Int, value: parseInt(req.query.saltpanId, 10) });
    }
    if (req.query.startDate) {
      conds.push('er.ExpenseDate >= @StartDate');
      params.push({ name: 'StartDate', type: sql.Date, value: req.query.startDate });
    }
    if (req.query.endDate) {
      conds.push('er.ExpenseDate <= @EndDate');
      params.push({ name: 'EndDate', type: sql.Date, value: req.query.endDate });
    }
    if (req.query.status) {
      conds.push('er.Status = @Status');
      params.push({ name: 'Status', type: sql.NVarChar(30), value: req.query.status });
    }

    const whereSql = conds.join(' AND ');
    const countRes = await executeQuery(`SELECT COUNT(*) AS Total FROM dbo.ExpenseRegister er WHERE ${whereSql}`, params);
    const rowsRes = await executeQuery(
      `SELECT er.*, ec.CategoryCode, ec.CategoryName, s.PanNumber, s.PanName,
              u.FullName AS EnteredByName, ap.FullName AS ApprovedByName
       FROM dbo.ExpenseRegister er
       INNER JOIN dbo.ExpenseCategories ec ON ec.CategoryId = er.CategoryId
       LEFT JOIN dbo.Saltpans s ON s.SaltpanId = er.SaltpanId
       INNER JOIN dbo.Users u ON u.UserId = er.EnteredBy
       LEFT JOIN dbo.Users ap ON ap.UserId = er.ApprovedBy
       WHERE ${whereSql}
       ORDER BY er.ExpenseDate DESC, er.ExpenseId DESC
       OFFSET @Offset ROWS FETCH NEXT @Limit ROWS ONLY`,
      params
    );
    res.json(paginatedResponse(rowsRes.recordset, countRes.recordset[0].Total, page, limit));
  } catch (err) {
    next(err);
  }
}

async function createExpense(req, res, next) {
  try {
    const b = req.body;
    const autoApprove = req.user.role !== 'SUPERVISOR';
    const status = autoApprove ? 'APPROVED' : 'SUBMITTED';

    const created = await withTransaction(async (tx, s) => {
      if (b.idempotencyKey) {
        const dup = await new s.Request(tx)
          .input('Key', s.NVarChar(80), b.idempotencyKey)
          .query(`SELECT * FROM dbo.ExpenseRegister WHERE IdempotencyKey = @Key`);
        if (dup.recordset[0]) return dup.recordset[0];
      }

      const dupExp = await new s.Request(tx)
        .input('ExpenseDate', s.Date, b.expenseDate)
        .input('CategoryId', s.Int, b.categoryId)
        .input('SaltpanId', s.Int, b.saltpanId || 0)
        .input('Amount', s.Decimal(16, 2), b.amount)
        .input('Description', s.NVarChar(400), b.description)
        .query(`
          SELECT TOP 1 ExpenseId FROM dbo.ExpenseRegister
          WHERE ExpenseDate = @ExpenseDate
            AND CategoryId = @CategoryId
            AND ISNULL(SaltpanId, 0) = @SaltpanId
            AND Amount = @Amount
            AND LOWER(LTRIM(RTRIM(Description))) = LOWER(LTRIM(RTRIM(@Description)))
            AND Status <> 'REJECTED'
        `);
      if (dupExp.recordset[0]) {
        throw new ApiError(409, `Duplicate entry blocked: Identical expense already recorded on ${b.expenseDate}`);
      }

      const seqRes = await new s.Request(tx).query(`SELECT ISNULL(MAX(ExpenseId), 0) + 1 AS NextId FROM dbo.ExpenseRegister`);
      const nextNum = String(seqRes.recordset[0].NextId).padStart(4, '0');
      const year = new Date(b.expenseDate).getFullYear();
      const expenseNumber = `EXP-${year}-${nextNum}`;

      const ins = await new s.Request(tx)
        .input('ExpenseNumber', s.NVarChar(40), expenseNumber)
        .input('ExpenseDate', s.Date, b.expenseDate)
        .input('CategoryId', s.Int, b.categoryId)
        .input('SaltpanId', s.Int, b.saltpanId || null)
        .input('Description', s.NVarChar(400), b.description)
        .input('Amount', s.Decimal(16, 2), b.amount)
        .input('PaymentMethod', s.NVarChar(30), b.paymentMethod)
        .input('ReferenceNumber', s.NVarChar(80), b.referenceNumber || null)
        .input('VendorName', s.NVarChar(120), b.vendorName || null)
        .input('EnteredBy', s.Int, req.user.userId)
        .input('ApprovedBy', s.Int, autoApprove ? req.user.userId : null)
        .input('ApprovedAt', s.DateTime2(3), autoApprove ? new Date() : null)
        .input('Status', s.NVarChar(30), status)
        .input('Remarks', s.NVarChar(400), b.remarks || null)
        .input('IdempotencyKey', s.NVarChar(80), b.idempotencyKey || null)
        .query(`
          INSERT INTO dbo.ExpenseRegister
            (ExpenseNumber, ExpenseDate, CategoryId, SaltpanId, Description, Amount, PaymentMethod, ReferenceNumber, VendorName, EnteredBy, ApprovedBy, ApprovedAt, Status, Remarks, IdempotencyKey)
          OUTPUT INSERTED.*
          VALUES
            (@ExpenseNumber, @ExpenseDate, @CategoryId, @SaltpanId, @Description, @Amount, @PaymentMethod, @ReferenceNumber, @VendorName, @EnteredBy, @ApprovedBy, @ApprovedAt, @Status, @Remarks, @IdempotencyKey)
        `);
      const exp = ins.recordset[0];

      if (!autoApprove) {
        const appIns = await new s.Request(tx)
          .input('RecordId', s.Int, exp.ExpenseId)
          .input('SaltpanId', s.Int, b.saltpanId || null)
          .input('SubmittedBy', s.Int, req.user.userId)
          .query(`
            INSERT INTO dbo.Approvals (ModuleName, RecordId, SaltpanId, SubmittedBy, CurrentStatus)
            OUTPUT INSERTED.ApprovalId
            VALUES ('ExpenseRegister', @RecordId, @SaltpanId, @SubmittedBy, 'SUBMITTED')
          `);
        await new s.Request(tx)
          .input('ApprovalId', s.Int, appIns.recordset[0].ApprovalId)
          .input('ActionBy', s.Int, req.user.userId)
          .query(`INSERT INTO dbo.ApprovalHistory (ApprovalId, Action, FromStatus, ToStatus, ActionBy, Comments) VALUES (@ApprovalId, 'SUBMITTED', 'DRAFT', 'SUBMITTED', @ActionBy, 'Expense entry submitted')`);

        await createNotification({
          transaction: tx,
          roleTarget: 'MANAGER',
          title: `Expense Submitted (${expenseNumber})`,
          message: `${req.user.fullName} submitted expense ${expenseNumber} of ${b.amount}.`,
          notificationType: 'PENDING_VERIFICATION',
          relatedModule: 'ExpenseRegister',
          relatedRecordId: exp.ExpenseId,
        });
      }

      await logAudit({
        transaction: tx,
        userId: req.user.userId,
        username: req.user.username,
        action: 'CREATE',
        module: 'ExpenseRegister',
        recordId: exp.ExpenseId,
        newValue: exp,
        ipAddress: req.clientIp,
      });

      return exp;
    });

    res.status(201).json({ success: true, data: created });
  } catch (err) {
    next(err);
  }
}

async function getExpenseSummaryAndCostPerMT(req, res, next) {
  try {
    const today = new Date().toISOString().slice(0, 10);
    const monthStart = `${today.slice(0, 8)}01`;
    const startDate = req.query.startDate || monthStart;
    const endDate = req.query.endDate || today;
    const saltpanId = req.query.saltpanId ? parseInt(req.query.saltpanId, 10) : null;

    const costRes = await executeQuery(
      `EXEC dbo.sp_GetProductionCostPerMT @StartDate = @StartDate, @EndDate = @EndDate, @SaltpanId = @SaltpanId`,
      [
        { name: 'StartDate', type: sql.Date, value: startDate },
        { name: 'EndDate', type: sql.Date, value: endDate },
        { name: 'SaltpanId', type: sql.Int, value: saltpanId },
      ]
    );

    const byCategory = await executeQuery(
      `SELECT ec.CategoryCode, ec.CategoryName, ISNULL(SUM(er.Amount), 0) AS TotalAmount, COUNT(er.ExpenseId) AS EntryCount
       FROM dbo.ExpenseCategories ec
       LEFT JOIN dbo.ExpenseRegister er
         ON er.CategoryId = ec.CategoryId
         AND er.ExpenseDate BETWEEN @StartDate AND @EndDate
         AND er.Status <> 'REJECTED'
         AND (@SaltpanId IS NULL OR er.SaltpanId = @SaltpanId)
       WHERE ec.IsActive = 1
       GROUP BY ec.CategoryCode, ec.CategoryName
       ORDER BY TotalAmount DESC`,
      [
        { name: 'StartDate', type: sql.Date, value: startDate },
        { name: 'EndDate', type: sql.Date, value: endDate },
        { name: 'SaltpanId', type: sql.Int, value: saltpanId },
      ]
    );

    const byPan = await executeQuery(
      `SELECT ISNULL(s.PanNumber, 'COMMON') AS PanNumber, ISNULL(s.PanName, 'Common / Plant Overhead') AS PanName,
              SUM(er.Amount) AS TotalAmount
       FROM dbo.ExpenseRegister er
       LEFT JOIN dbo.Saltpans s ON s.SaltpanId = er.SaltpanId
       WHERE er.ExpenseDate BETWEEN @StartDate AND @EndDate
         AND er.Status <> 'REJECTED'
         AND (@SaltpanId IS NULL OR er.SaltpanId = @SaltpanId)
       GROUP BY s.PanNumber, s.PanName
       ORDER BY TotalAmount DESC`,
      [
        { name: 'StartDate', type: sql.Date, value: startDate },
        { name: 'EndDate', type: sql.Date, value: endDate },
        { name: 'SaltpanId', type: sql.Int, value: saltpanId },
      ]
    );

    res.json({
      success: true,
      data: {
        startDate,
        endDate,
        costSummary: costRes.recordset[0] || {},
        byCategory: byCategory.recordset,
        bySaltpan: byPan.recordset,
        accountingNote: 'Operational expense register & production cost per MT only (not a statutory GST/tax general ledger).',
      },
    });
  } catch (err) {
    next(err);
  }
}

let otherExpensesEnsured = false;
async function ensureOtherExpensesTable() {
  if (otherExpensesEnsured) return;
  await executeQuery(`
    IF OBJECT_ID('dbo.OtherExpenses', 'U') IS NULL
    BEGIN
      CREATE TABLE dbo.OtherExpenses (
        OtherExpenseId INT IDENTITY(1,1) PRIMARY KEY,
        ExpenseName NVARCHAR(200) NOT NULL,
        Cost DECIMAL(14,2) NOT NULL DEFAULT 0,
        CreatedBy INT NULL,
        IsActive BIT NOT NULL DEFAULT 1,
        CreatedAt DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        UpdatedAt DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
      );
    END
  `);
  otherExpensesEnsured = true;
}

async function listOtherExpenses(req, res, next) {
  try {
    await ensureOtherExpensesTable();
    const r = await executeQuery(`
      SELECT OtherExpenseId, ExpenseName, Cost, CreatedBy, CreatedAt, UpdatedAt
      FROM dbo.OtherExpenses
      WHERE IsActive = 1
      ORDER BY OtherExpenseId DESC
    `);
    res.json({ success: true, data: r.recordset || [] });
  } catch (err) {
    next(err);
  }
}

async function createOtherExpense(req, res, next) {
  try {
    await ensureOtherExpensesTable();
    const expenseName = String(req.body?.expenseName || '').trim();
    const cost = Number(req.body?.cost);
    if (!expenseName) return res.status(400).json({ success: false, message: 'Expense name is required' });
    if (!Number.isFinite(cost) || cost < 0) return res.status(400).json({ success: false, message: 'Valid cost is required' });
    const r = await executeQuery(
      `INSERT INTO dbo.OtherExpenses (ExpenseName, Cost, CreatedBy, IsActive)
       OUTPUT INSERTED.*
       VALUES (@ExpenseName, @Cost, @CreatedBy, 1)`,
      [
        { name: 'ExpenseName', type: sql.NVarChar(200), value: expenseName },
        { name: 'Cost', type: sql.Decimal(14, 2), value: cost },
        { name: 'CreatedBy', type: sql.Int, value: req.user?.userId || null },
      ]
    );
    res.status(201).json({ success: true, data: r.recordset[0], message: 'Other expense added' });
  } catch (err) {
    next(err);
  }
}

async function updateOtherExpense(req, res, next) {
  try {
    await ensureOtherExpensesTable();
    const id = parseInt(req.params.id, 10);
    const expenseName = String(req.body?.expenseName || '').trim();
    const cost = Number(req.body?.cost);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ success: false, message: 'Invalid expense ID' });
    if (!expenseName) return res.status(400).json({ success: false, message: 'Expense name is required' });
    if (!Number.isFinite(cost) || cost < 0) return res.status(400).json({ success: false, message: 'Valid cost is required' });
    const r = await executeQuery(
      `UPDATE dbo.OtherExpenses
       SET ExpenseName = @ExpenseName, Cost = @Cost, UpdatedAt = SYSUTCDATETIME()
       OUTPUT INSERTED.*
       WHERE OtherExpenseId = @Id AND IsActive = 1`,
      [
        { name: 'Id', type: sql.Int, value: id },
        { name: 'ExpenseName', type: sql.NVarChar(200), value: expenseName },
        { name: 'Cost', type: sql.Decimal(14, 2), value: cost },
      ]
    );
    if (!r.recordset[0]) return res.status(404).json({ success: false, message: 'Other expense not found' });
    res.json({ success: true, data: r.recordset[0], message: 'Other expense updated' });
  } catch (err) {
    next(err);
  }
}

async function deleteOtherExpense(req, res, next) {
  try {
    await ensureOtherExpensesTable();
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ success: false, message: 'Invalid expense ID' });
    const r = await executeQuery(
      `UPDATE dbo.OtherExpenses SET IsActive = 0, UpdatedAt = SYSUTCDATETIME() OUTPUT INSERTED.OtherExpenseId WHERE OtherExpenseId = @Id AND IsActive = 1`,
      [{ name: 'Id', type: sql.Int, value: id }]
    );
    if (!r.recordset[0]) return res.status(404).json({ success: false, message: 'Other expense not found' });
    res.json({ success: true, message: 'Other expense deleted' });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  listExpenseCategories,
  listExpenses,
  createExpense,
  getExpenseSummaryAndCostPerMT,
  listOtherExpenses,
  createOtherExpense,
  updateOtherExpense,
  deleteOtherExpense,
};
