const express = require('express');
const router = express.Router();
const authenticate = require('../middleware/auth');
const { requireRoles } = require('../middleware/rbac');
const ctrl = require('../controllers/dashboardController');

router.use(authenticate);

router.get('/today-work', requireRoles('SUPERVISOR', 'MANAGER', 'MD', 'PA', 'ADMIN'), ctrl.getTodayWorkChecklist);
router.get('/tomorrow-work', requireRoles('SUPERVISOR', 'MANAGER', 'MD', 'PA', 'ADMIN'), ctrl.getTomorrowWorkChecklist);
router.get('/supervisor', requireRoles('SUPERVISOR'), ctrl.getSupervisorDashboard);
router.get('/manager', requireRoles('MANAGER', 'PA'), ctrl.getManagerDashboard);
router.get('/md', requireRoles('MD'), ctrl.getMdDashboard);
router.post('/md/config', requireRoles('MD'), ctrl.updateMdCostConfig);
router.post('/md/add-area', requireRoles('MD'), ctrl.addMdArea);
router.post('/md/add-acres', requireRoles('MD'), ctrl.addMdAcres);

module.exports = router;
