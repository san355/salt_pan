const express = require('express');
const router = express.Router();
const authenticate = require('../middleware/auth');
const { requireRoles } = require('../middleware/rbac');
const validate = require('../middleware/validate');
const ctrl = require('../controllers/densityController');
const { densityReadingSchema, weatherLogSchema } = require('../validations/operationsValidation');

router.use(authenticate, requireRoles('SUPERVISOR', 'MANAGER', 'MD', 'PA'));

router.get('/density-readings', ctrl.listDensityReadings);
router.post('/density-readings', requireRoles('SUPERVISOR'), validate(densityReadingSchema), ctrl.createDensityReading);
router.get('/weather-logs', ctrl.listWeatherLogs);
router.post('/weather-logs', requireRoles('SUPERVISOR'), validate(weatherLogSchema), ctrl.createWeatherLog);

module.exports = router;
