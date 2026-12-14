const express = require('express');
const router = express.Router();
const authenticate = require('../middleware/auth');
const { requireRoles } = require('../middleware/rbac');
const validate = require('../middleware/validate');
const ctrl = require('../controllers/productionController');
const { gypsumEntrySchema, saltProductionSchema, productionTargetSchema } = require('../validations/operationsValidation');

router.use(authenticate, requireRoles('SUPERVISOR', 'MANAGER', 'MD', 'PA'));

router.get('/gypsum-entries', ctrl.listGypsumEntries);
router.get('/gypsum-summary', ctrl.getGypsumSummaryReport);
router.post('/gypsum-entries', requireRoles('SUPERVISOR'), validate(gypsumEntrySchema), ctrl.createGypsumEntry);

router.get('/salt-production', ctrl.listSaltProduction);
router.post('/salt-production', requireRoles('SUPERVISOR'), validate(saltProductionSchema), ctrl.createSaltProduction);

router.get('/production-targets', requireRoles('SUPERVISOR', 'MANAGER', 'MD', 'PA'), ctrl.listProductionTargets);
router.post('/production-targets', requireRoles('MANAGER'), validate(productionTargetSchema), ctrl.upsertProductionTarget);

module.exports = router;
