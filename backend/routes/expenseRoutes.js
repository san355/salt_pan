const express = require('express');
const router = express.Router();
const authenticate = require('../middleware/auth');
const { requireRoles } = require('../middleware/rbac');
const validate = require('../middleware/validate');
const ctrl = require('../controllers/expenseController');
const { expenseSchema } = require('../validations/operationsValidation');

router.use('/expense-categories', authenticate, requireRoles('SUPERVISOR', 'MANAGER', 'MD', 'PA'));
router.use('/expenses', authenticate, requireRoles('SUPERVISOR', 'MANAGER', 'MD', 'PA'));

router.get('/expense-categories', ctrl.listExpenseCategories);
router.get('/expenses', requireRoles('SUPERVISOR', 'MANAGER', 'MD', 'PA'), ctrl.listExpenses);
router.post('/expenses', requireRoles('MANAGER'), validate(expenseSchema), ctrl.createExpense);
router.get('/expenses/cost-per-mt', requireRoles('SUPERVISOR', 'MANAGER', 'MD', 'PA'), ctrl.getExpenseSummaryAndCostPerMT);

router.use('/other-expenses', authenticate, requireRoles('SUPERVISOR', 'MANAGER', 'MD', 'PA', 'ADMIN'));
router.get('/other-expenses', ctrl.listOtherExpenses);
router.post('/other-expenses', ctrl.createOtherExpense);
router.put('/other-expenses/:id', ctrl.updateOtherExpense);
router.delete('/other-expenses/:id', ctrl.deleteOtherExpense);

router.use('/eb-readings', authenticate, requireRoles('SUPERVISOR', 'MANAGER', 'MD', 'PA', 'ADMIN'));
router.get('/eb-readings', ctrl.listEbReadings);
router.post('/eb-readings', ctrl.createEbReading);
router.put('/eb-readings/:id', ctrl.updateEbReading);
router.delete('/eb-readings/:id', ctrl.deleteEbReading);

module.exports = router;
