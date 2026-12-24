const express = require('express');
const router = express.Router();
const ctrl = require('../controllers/saltHarvestController');
const authenticate = require('../middleware/auth');
const { requireRoles } = require('../middleware/rbac');

router.use(authenticate);

router.get('/config', requireRoles('SUPERVISOR', 'MANAGER', 'MD', 'PA', 'ADMIN'), ctrl.getHarvestConfig);
router.put('/config', requireRoles('MANAGER', 'MD', 'ADMIN'), ctrl.updateHarvestConfig);
router.get('/summary', requireRoles('SUPERVISOR', 'MANAGER', 'MD', 'PA', 'ADMIN'), ctrl.getHarvestSummary);
router.get('/schedule', requireRoles('SUPERVISOR', 'MANAGER', 'MD', 'PA', 'ADMIN'), ctrl.getHarvestSchedule);
router.post('/entries', requireRoles('SUPERVISOR', 'MANAGER', 'MD', 'PA', 'ADMIN'), ctrl.createHarvestEntry);
router.get('/history', requireRoles('SUPERVISOR', 'MANAGER', 'MD', 'PA', 'ADMIN'), ctrl.getHarvestHistory);

module.exports = router;
