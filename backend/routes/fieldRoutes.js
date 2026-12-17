const express = require('express');
const router = express.Router();
const authenticate = require('../middleware/auth');
const { requireRoles } = require('../middleware/rbac');
const { uploadPhoto } = require('../middleware/upload');
const ctrl = require('../controllers/fieldController');

router.use(authenticate, requireRoles('SUPERVISOR', 'MANAGER', 'MD', 'PA', 'ADMIN'));

// Sites
router.get('/sites', ctrl.listSites);
router.post('/sites', requireRoles('MANAGER'), ctrl.createSite);
router.put('/sites/:id', requireRoles('MANAGER'), ctrl.updateSite);

// Areas & Sections
router.get('/areas', ctrl.listAreas);
router.post('/areas', requireRoles('MANAGER'), ctrl.createArea);
router.get('/sections', ctrl.listSections);
router.post('/sections', requireRoles('MANAGER'), ctrl.createSection);

// Pans & Grid Mapping
router.get('/pans', ctrl.listPans);
router.post('/pans', requireRoles('MANAGER'), ctrl.createPan);
router.get('/pans/:panId/grid', ctrl.getPanGrid);
router.post('/pans/:panId/grid/version', requireRoles('MANAGER'), ctrl.createGridLayoutVersion);
router.get('/pans/:panId/measurements', ctrl.listPanMeasurements);
router.post('/pans/:panId/measurements', requireRoles('SUPERVISOR'), ctrl.createPanMeasurement);

// Secure Photo Upload
router.post('/upload-photo', requireRoles('SUPERVISOR'), uploadPhoto.single('photo'), ctrl.uploadFieldPhoto);

module.exports = router;
