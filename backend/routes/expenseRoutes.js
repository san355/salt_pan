const express = require('express');
const router = express.Router();
const authenticate = require('../middleware/auth');
const { requireRoles } = require('../middleware/rbac');
const validate = require('../middleware/validate');
const ctrl = require('../controllers/expenseController');
const { expenseSchema } = require('../validations/operationsValidation');

router.use('/expense-categories', authenticate, requireRoles('MANAGER', 'MD'));
router.use('/expenses', authenticate, requireRoles('MANAGER', 'MD'));

router.get('/expense-categories', ctrl.listExpenseCategories);
router.get('/expenses', requireRoles('MANAGER', 'MD'), ctrl.listExpenses);
router.post('/expenses', requireRoles('MANAGER'), validate(expenseSchema), ctrl.createExpense);
router.get('/expenses/cost-per-mt', requireRoles('MANAGER', 'MD'), ctrl.getExpenseSummaryAndCostPerMT);

module.exports = router;
