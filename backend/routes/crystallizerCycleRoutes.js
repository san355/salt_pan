const express = require('express');
const router = express.Router();
const authenticate = require('../middleware/auth');
const { requireRoles } = require('../middleware/rbac');
const ctrl = require('../controllers/crystallizerCycleController');

router.use(authenticate);

router.get('/', requireRoles('SUPERVISOR', 'MANAGER', 'MD', 'ADMIN'), ctrl.getCycles);
router.post('/', requireRoles('SUPERVISOR', 'MANAGER', 'ADMIN'), ctrl.createCycle);
router.patch('/:id/status', requireRoles('SUPERVISOR', 'MANAGER', 'ADMIN'), ctrl.updateCycleStatus);

module.exports = router;
