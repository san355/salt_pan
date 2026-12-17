const express = require('express');
const router = express.Router();
const authenticate = require('../middleware/auth');
const { requireRoles } = require('../middleware/rbac');
const validate = require('../middleware/validate');
const ctrl = require('../controllers/inventoryController');
const { stockAdjustSchema, openingStockSchema, dispatchSchema } = require('../validations/operationsValidation');

router.use('/stock', authenticate, requireRoles('SUPERVISOR', 'MANAGER', 'MD', 'PA'));
router.use('/stock-transactions', authenticate, requireRoles('SUPERVISOR', 'MANAGER', 'MD', 'PA'));
router.use('/dispatch', authenticate, requireRoles('SUPERVISOR', 'MANAGER', 'MD', 'PA'));

router.get('/stock', ctrl.getStock);
router.get('/stock/verifications', ctrl.listStockVerifications);
router.post('/stock/verify', requireRoles('MANAGER', 'MD', 'ADMIN'), ctrl.verifyStock);
router.get('/stock-transactions', ctrl.listStockTransactions);
router.post('/stock/adjust', requireRoles('MANAGER'), validate(stockAdjustSchema), ctrl.adjustStock);
router.post('/stock/opening', requireRoles('MANAGER', 'MD', 'PA', 'ADMIN'), validate(openingStockSchema), ctrl.setOpeningStock);

router.get('/dispatch', ctrl.listDispatches);
router.post('/dispatch', requireRoles('MANAGER'), validate(dispatchSchema), ctrl.createDispatch);
router.patch('/dispatch/:id/status', requireRoles('MANAGER'), ctrl.updateDispatchStatus);

module.exports = router;
