const express = require('express');
const router = express.Router();
const authenticate = require('../middleware/auth');
const { requireRoles } = require('../middleware/rbac');
const validate = require('../middleware/validate');
const ctrl = require('../controllers/labourController');
const { attendanceSchema, workAllocationSchema } = require('../validations/operationsValidation');

router.use(authenticate, requireRoles('SUPERVISOR', 'MANAGER', 'MD', 'PA', 'ADMIN'));

router.get('/ganganis', ctrl.listGanganis);
router.post('/ganganis', requireRoles('MANAGER', 'MD', 'PA', 'ADMIN'), ctrl.createGangani);
router.put('/ganganis/:id', requireRoles('MANAGER', 'MD', 'PA', 'ADMIN'), ctrl.updateGangani);
router.delete('/ganganis/:id', requireRoles('MANAGER', 'MD', 'PA', 'ADMIN'), ctrl.deleteGangani);

router.get('/ganganis/categories', ctrl.listGanganiCategories);
router.post('/ganganis/categories', ctrl.createGanganiCategory);
router.delete('/ganganis/categories/:id', ctrl.deleteGanganiCategory);

router.get('/ganganis/entries', ctrl.listGanganiEntries);
router.get('/ganganis/weekly-summary', ctrl.getGanganiWeeklySummary);
router.post('/ganganis/entries', requireRoles('SUPERVISOR'), ctrl.createGanganiEntry);
router.delete('/ganganis/entries/:id', requireRoles('SUPERVISOR', 'MANAGER', 'MD', 'ADMIN'), ctrl.deleteGanganiEntry);

router.get('/attendance', ctrl.listAttendance);
router.get('/attendance/absence-summary', ctrl.getAbsenceSummary);
router.post('/attendance', requireRoles('SUPERVISOR'), validate(attendanceSchema), ctrl.markAttendance);
router.post('/attendance/absence', requireRoles('SUPERVISOR', 'MANAGER'), ctrl.recordOrUpdateAbsence);
router.get('/labour/area-supervisors', requireRoles('SUPERVISOR', 'MANAGER', 'MD', 'PA', 'ADMIN'), ctrl.getAreaSupervisors);

router.get('/work-allocations', ctrl.listWorkAllocations);
router.post('/work-allocations', requireRoles('SUPERVISOR'), validate(workAllocationSchema), ctrl.createWorkAllocation);

router.get('/wages/monthly', ctrl.getMonthlyWageSummary);
router.get('/wages/salary-ledger', ctrl.getSalaryLedgerSummary);
router.post('/wages/payments', requireRoles('MANAGER', 'MD'), ctrl.recordSalaryPayment);

router.get('/labour/permission-requests', ctrl.listWorkerPermissionRequests);
router.post('/labour/permission-requests', requireRoles('SUPERVISOR'), ctrl.createWorkerPermissionRequest);
router.post('/labour/permission-requests/:id/review', requireRoles('MANAGER'), ctrl.reviewWorkerPermissionRequest);

module.exports = router;
