const express = require('express');
const router = express.Router();
const authenticate = require('../middleware/auth');
const { requireRoles } = require('../middleware/rbac');
const validate = require('../middleware/validate');
const ctrl = require('../controllers/masterController');
const {
  saltpanSchema,
  reservoirSchema,
  crystallizerSchema,
  employeeSchema,
  equipmentSchema,
  productSchema,
  customerSchema,
  vehicleSchema,
  statusToggleSchema,
  settingUpdateSchema,
} = require('../validations/masterValidation');

router.use(authenticate, requireRoles('SUPERVISOR', 'MANAGER', 'MD', 'PA', 'ADMIN'));

// Saltpans
router.get('/saltpans', ctrl.listSaltpans);
router.get('/saltpans/:id', ctrl.getSaltpan);
router.post('/saltpans', requireRoles('MD'), validate(saltpanSchema), ctrl.createSaltpan);
router.put('/saltpans/:id', requireRoles('MD'), validate(saltpanSchema), ctrl.updateSaltpan);
router.patch('/saltpans/:id/status', requireRoles('MD'), validate(statusToggleSchema), ctrl.toggleSaltpanStatus);

// Reservoirs
router.get('/reservoirs', ctrl.listReservoirs);
router.post('/reservoirs', requireRoles('MD'), validate(reservoirSchema), ctrl.createReservoir);
router.put('/reservoirs/:id', requireRoles('MD'), validate(reservoirSchema), ctrl.updateReservoir);
router.patch('/reservoirs/:id/status', requireRoles('MD'), validate(statusToggleSchema), ctrl.toggleReservoirStatus);

// Crystallizers
router.get('/crystallizers', ctrl.listCrystallizers);
router.post('/crystallizers', requireRoles('MD'), validate(crystallizerSchema), ctrl.createCrystallizer);
router.put('/crystallizers/:id', requireRoles('MD'), validate(crystallizerSchema), ctrl.updateCrystallizer);
router.patch('/crystallizers/:id/status', requireRoles('MD'), validate(statusToggleSchema), ctrl.toggleCrystallizerStatus);

// Employees
router.get('/employees', ctrl.listEmployees);
router.post('/employees', requireRoles('SUPERVISOR', 'MANAGER', 'MD', 'ADMIN'), validate(employeeSchema), ctrl.createEmployee);
router.put('/employees/:id', requireRoles('SUPERVISOR', 'MANAGER', 'MD', 'ADMIN'), validate(employeeSchema), ctrl.updateEmployee);
router.delete('/employees/:id', requireRoles('SUPERVISOR', 'MANAGER', 'MD', 'ADMIN'), ctrl.deleteEmployee);
router.patch('/employees/:id/status', requireRoles('MANAGER', 'MD', 'ADMIN'), validate(statusToggleSchema), ctrl.toggleEmployeeStatus);

// Equipment
router.get('/equipment', ctrl.listEquipment);
router.post('/equipment', requireRoles('SUPERVISOR', 'MANAGER', 'MD', 'ADMIN'), validate(equipmentSchema), ctrl.createEquipment);
router.put('/equipment/:id', requireRoles('MANAGER', 'MD', 'ADMIN'), validate(equipmentSchema), ctrl.updateEquipment);
router.patch('/equipment/:id/status', requireRoles('MANAGER', 'MD', 'ADMIN'), validate(statusToggleSchema), ctrl.toggleEquipmentStatus);

// Products
router.get('/products', ctrl.listProducts);
router.post('/products', requireRoles('MD'), validate(productSchema), ctrl.createProduct);
router.put('/products/:id', requireRoles('MD'), validate(productSchema), ctrl.updateProduct);
router.patch('/products/:id/status', requireRoles('MD'), validate(statusToggleSchema), ctrl.toggleProductStatus);

// Customers
router.get('/customers', ctrl.listCustomers);
router.post('/customers', requireRoles('MD'), validate(customerSchema), ctrl.createCustomer);
router.put('/customers/:id', requireRoles('MD'), validate(customerSchema), ctrl.updateCustomer);
router.patch('/customers/:id/status', requireRoles('MD'), validate(statusToggleSchema), ctrl.toggleCustomerStatus);

// Vehicles
router.get('/vehicles', ctrl.listVehicles);
router.post('/vehicles', requireRoles('MD'), validate(vehicleSchema), ctrl.createVehicle);
router.put('/vehicles/:id', requireRoles('MD'), validate(vehicleSchema), ctrl.updateVehicle);
router.patch('/vehicles/:id/status', requireRoles('MD'), validate(statusToggleSchema), ctrl.toggleVehicleStatus);

// Settings are available to all roles for reading; MD and Manager can update operational thresholds.
router.get('/settings', ctrl.getSettings);
router.put('/settings', requireRoles('MD', 'MANAGER'), validate(settingUpdateSchema), ctrl.updateSettings);

module.exports = router;
