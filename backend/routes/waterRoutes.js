const express = require('express');
const router = express.Router();
const authenticate = require('../middleware/auth');
const { requireRoles } = require('../middleware/rbac');
const validate = require('../middleware/validate');
const ctrl = require('../controllers/waterController');
const { waterEntrySchema, waterTransferSchema } = require('../validations/operationsValidation');

router.use(authenticate, requireRoles('SUPERVISOR', 'MANAGER', 'MD', 'PA'));

router.get('/water-entries', ctrl.listWaterEntries);
router.post('/water-entries', requireRoles('SUPERVISOR'), validate(waterEntrySchema), ctrl.createWaterEntry);
router.get('/water-transfers', ctrl.listWaterTransfers);
router.post('/water-transfers', requireRoles('SUPERVISOR'), validate(waterTransferSchema), ctrl.createWaterTransfer);
router.get('/water-balances', ctrl.getWaterBalances);

module.exports = router;
