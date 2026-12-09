const express = require('express');
const router = express.Router();
const authenticate = require('../middleware/auth');
const { requireRoles } = require('../middleware/rbac');
const validate = require('../middleware/validate');
const ctrl = require('../controllers/dailyEntriesController');
const { dailyEntrySchema } = require('../validations/operationsValidation');

router.use(authenticate, requireRoles('SUPERVISOR', 'MANAGER', 'MD'));

router.get('/', ctrl.listDailyEntries);
router.get('/:id', ctrl.getDailyEntry);
router.post('/', requireRoles('SUPERVISOR'), validate(dailyEntrySchema), ctrl.createDailyEntry);
router.put('/:id', requireRoles('SUPERVISOR', 'MANAGER'), validate(dailyEntrySchema), ctrl.updateDailyEntry);

module.exports = router;
