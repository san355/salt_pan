const express = require('express');
const router = express.Router();
const authenticate = require('../middleware/auth');
const { requireRoles } = require('../middleware/rbac');
const ctrl = require('../controllers/locationPlotController');

router.use(authenticate, requireRoles('SUPERVISOR', 'MANAGER', 'MD', 'PA', 'ADMIN'));

router.get('/', ctrl.listLocationPlots);
router.get('/invalid-alerts', ctrl.listInvalidPlotAlerts);
router.get('/pan-data', requireRoles('SUPERVISOR', 'MANAGER', 'MD', 'PA', 'ADMIN'), ctrl.listPanData);
router.get('/grid', requireRoles('SUPERVISOR', 'MANAGER', 'MD', 'PA', 'ADMIN'), ctrl.getSaltPanGrid);
router.get('/grid/:saltpanId/details', requireRoles('SUPERVISOR', 'MANAGER', 'MD', 'PA', 'ADMIN'), ctrl.getSaltPanDetail);
router.get('/pan-records/:saltpanId', requireRoles('SUPERVISOR', 'MANAGER', 'MD', 'PA', 'ADMIN'), ctrl.getPanRecords);
router.post('/pan-data', requireRoles('MANAGER', 'MD', 'ADMIN'), ctrl.createPanData);
router.delete('/pan-data-all', requireRoles('MANAGER', 'MD', 'ADMIN'), ctrl.deleteAllPanData);
router.delete('/pan-data/:plotId', requireRoles('MANAGER', 'MD', 'ADMIN'), ctrl.deletePanData);
router.put('/pan-dimensions/:saltpanId', requireRoles('MANAGER', 'ADMIN'), ctrl.updatePanDimensions);
router.put('/pan-name/:saltpanId', requireRoles('MANAGER', 'MD', 'ADMIN'), ctrl.updatePanName);
router.put('/pan-category/:saltpanId', requireRoles('SUPERVISOR', 'MANAGER', 'MD', 'ADMIN'), ctrl.updatePanCategory);
router.put('/pan-gps/:saltpanId', requireRoles('MANAGER', 'MD', 'ADMIN'), ctrl.updatePanGps);
router.get('/:plotId/pans', ctrl.getPlotPans);
router.post('/:plotId/generate-pans', requireRoles('MANAGER', 'MD', 'ADMIN'), ctrl.generatePlotPans);
router.put('/:plotId', requireRoles('SUPERVISOR'), ctrl.updateLocationPlot);
router.post('/entries', requireRoles('SUPERVISOR'), ctrl.savePlotEntry);
router.delete('/entries/:entryId', requireRoles('SUPERVISOR'), ctrl.deletePlotEntry);

module.exports = router;
