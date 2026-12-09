const express = require('express');
const router = express.Router();
const authenticate = require('../middleware/auth');
const { requireRoles } = require('../middleware/rbac');
const ctrl = require('../controllers/panTargetController');

router.use(authenticate);

router.get('/', requireRoles('SUPERVISOR', 'MANAGER', 'MD', 'ADMIN'), ctrl.getTargets);
router.get('/:saltpanId', requireRoles('SUPERVISOR', 'MANAGER', 'MD', 'ADMIN'), ctrl.getTargetByPan);
router.post('/', requireRoles('MANAGER', 'ADMIN'), ctrl.upsertTarget);

module.exports = router;
