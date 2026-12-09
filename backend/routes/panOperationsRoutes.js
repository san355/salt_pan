const express = require('express');
const router = express.Router();
const authenticate = require('../middleware/auth');
const { requireRoles } = require('../middleware/rbac');
const ctrl = require('../controllers/panOperationsController');

router.use(authenticate);

router.get('/entries', requireRoles('SUPERVISOR', 'MANAGER', 'MD', 'ADMIN'), ctrl.getPanEntries);
router.post('/entries', requireRoles('SUPERVISOR', 'MANAGER', 'ADMIN'), ctrl.submitPanEntry);
router.post('/entries/:id/review', requireRoles('MANAGER', 'ADMIN'), ctrl.reviewPanEntry);
router.get('/alerts', requireRoles('SUPERVISOR', 'MANAGER', 'MD', 'ADMIN'), ctrl.getAlerts);
router.post('/alerts/:alertId/acknowledge', requireRoles('SUPERVISOR', 'MANAGER', 'MD', 'ADMIN'), ctrl.acknowledgeAlert);

module.exports = router;
