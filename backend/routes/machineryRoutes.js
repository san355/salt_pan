const express = require('express');
const router = express.Router();
const authenticate = require('../middleware/auth');
const { requireRoles } = require('../middleware/rbac');
const validate = require('../middleware/validate');
const ctrl = require('../controllers/machineryController');
const {
  maintenanceSchema,
  breakdownSchema,
  machineCreateSchema,
  machineStatusLogSchema,
} = require('../validations/operationsValidation');

router.use(authenticate, requireRoles('SUPERVISOR', 'MANAGER', 'MD', 'PA'));

// Fixed Machine Master (Manager creates, MD/Supervisor/Manager view)
router.get('/machines', ctrl.listMachines);
router.post('/machines', requireRoles('MANAGER'), validate(machineCreateSchema), ctrl.createMachine);

// Supervisor Daily Machine Usage, Issues & Repair Logs (Supervisor creates, MD/Manager/Supervisor view)
router.get('/machine-status-logs', ctrl.listMachineStatusLogs);
router.post('/machine-status-logs', requireRoles('SUPERVISOR', 'MANAGER'), validate(machineStatusLogSchema), ctrl.createMachineStatusLog);

router.get('/maintenance-logs', ctrl.listMaintenanceLogs);
router.post('/maintenance-logs', requireRoles('SUPERVISOR'), validate(maintenanceSchema), ctrl.createMaintenanceLog);
router.put('/maintenance-logs/:id', requireRoles('MANAGER'), ctrl.updateMaintenanceLog);

router.get('/breakdowns', ctrl.listBreakdowns);
router.post('/breakdowns', requireRoles('SUPERVISOR'), validate(breakdownSchema), ctrl.createBreakdown);
router.put('/breakdowns/:id', requireRoles('MANAGER'), ctrl.updateBreakdown);

module.exports = router;
