const express = require('express');
const router = express.Router();
const authenticate = require('../middleware/auth');
const { requireRoles } = require('../middleware/rbac');
const ctrl = require('../controllers/dashboardController');

router.use(authenticate);

router.get('/supervisor', requireRoles('SUPERVISOR'), ctrl.getSupervisorDashboard);
router.get('/manager', requireRoles('MANAGER'), ctrl.getManagerDashboard);
router.get('/md', requireRoles('MD'), ctrl.getMdDashboard);

module.exports = router;
