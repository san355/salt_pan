const express = require('express');
const router = express.Router();
const authenticate = require('../middleware/auth');
const { requireRoles } = require('../middleware/rbac');
const validate = require('../middleware/validate');
const ctrl = require('../controllers/labourController');
const { attendanceSchema, workAllocationSchema } = require('../validations/operationsValidation');

router.use(authenticate, requireRoles('SUPERVISOR', 'MANAGER', 'MD'));

router.get('/attendance', ctrl.listAttendance);
router.post('/attendance', requireRoles('SUPERVISOR'), validate(attendanceSchema), ctrl.markAttendance);

router.get('/work-allocations', ctrl.listWorkAllocations);
router.post('/work-allocations', requireRoles('SUPERVISOR'), validate(workAllocationSchema), ctrl.createWorkAllocation);

router.get('/wages/monthly', ctrl.getMonthlyWageSummary);

module.exports = router;
