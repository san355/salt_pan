const express = require('express');
const router = express.Router();
const authenticate = require('../middleware/auth');
const { requireRoles } = require('../middleware/rbac');
const ctrl = require('../controllers/reportController');

router.use(authenticate, requireRoles('SUPERVISOR', 'MANAGER', 'MD', 'PA'));

router.get('/daily', ctrl.getDailyReport);
router.get('/monthly', ctrl.getMonthlyReport);
router.get('/production', ctrl.getProductionReport);
router.get('/:reportType', ctrl.getReportByType);

module.exports = router;
