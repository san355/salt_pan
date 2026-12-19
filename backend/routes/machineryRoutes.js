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
  machineTypeSchema,
  markMachineMaintainedSchema,
  machineStatusLogSchema,
} = require('../validations/operationsValidation');

router.use(authenticate, requireRoles('SUPERVISOR', 'MANAGER', 'MD', 'PA'));

// Machine Types & Substitute Counts (Manager adds/updates, all roles view)
router.get('/machine-types', ctrl.listMachineTypes);
router.post('/machine-types', requireRoles('MANAGER'), validate(machineTypeSchema), ctrl.createMachineType);
router.put('/machine-types/:id', requireRoles('MANAGER'), ctrl.updateMachineType);

// Fixed Machine Master & Purchase / Maintenance Schedules
router.get('/machines/next-code', requireRoles('SUPERVISOR', 'MANAGER', 'MD', 'PA', 'ADMIN'), ctrl.getNextMachineCode);
router.get('/machines', ctrl.listMachines);
router.post('/machines', requireRoles('SUPERVISOR', 'MANAGER', 'MD', 'PA', 'ADMIN'), validate(machineCreateSchema), ctrl.createMachine);
router.delete('/machines/:id', requireRoles('MANAGER', 'MD', 'PA', 'ADMIN'), ctrl.deleteMachine);
router.post('/machines/:id/mark-maintained', requireRoles('SUPERVISOR', 'MANAGER', 'MD', 'PA', 'ADMIN'), validate(markMachineMaintainedSchema), ctrl.markMachineMaintained);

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
