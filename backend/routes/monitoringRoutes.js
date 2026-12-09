const express = require('express');
const router = express.Router();
const authenticate = require('../middleware/auth');
const { requireRoles } = require('../middleware/rbac');
const monCtrl = require('../controllers/monitoringController');
const lifeCtrl = require('../controllers/lifecycleController');
const rakeCtrl = require('../controllers/rakingController');

router.use(authenticate, requireRoles('SUPERVISOR', 'MANAGER', 'MD'));

// Area-wise separate per-pan monitoring overview
router.get('/monitoring/area-overview', monCtrl.getAreaPanMonitoringOverview);

// Reservoir Monitoring
router.get('/monitoring/reservoir', monCtrl.listReservoirReadings);
router.post('/monitoring/reservoir', requireRoles('SUPERVISOR'), monCtrl.createReservoirReading);
router.patch('/monitoring/reservoir/:id/review', requireRoles('MANAGER'), (req, res, next) => { req.params.type = 'reservoir'; return monCtrl.reviewMonitoringReading(req, res, next); });

// Crystallizer Monitoring
router.get('/monitoring/crystallizer', monCtrl.listCrystallizerReadings);
router.post('/monitoring/crystallizer', requireRoles('SUPERVISOR'), monCtrl.createCrystallizerReading);
router.patch('/monitoring/crystallizer/:id/review', requireRoles('MANAGER'), (req, res, next) => { req.params.type = 'crystallizer'; return monCtrl.reviewMonitoringReading(req, res, next); });

// Production Lifecycle & Harvesting
router.get('/lifecycle/cycles', lifeCtrl.listCycles);
router.post('/lifecycle/cycles', requireRoles('SUPERVISOR'), lifeCtrl.createCycle);
router.put('/lifecycle/cycles/:id', requireRoles('SUPERVISOR'), lifeCtrl.updateCycle);
router.post('/lifecycle/cycles/:id/confirm-harvest', requireRoles('SUPERVISOR'), lifeCtrl.confirmHarvest);
router.get('/lifecycle/harvests', lifeCtrl.listHarvests);

// Daily Vertical & Horizontal Raking
router.get('/raking', rakeCtrl.listRakingEntries);
router.post('/raking', requireRoles('SUPERVISOR'), rakeCtrl.createRakingEntry);

module.exports = router;
