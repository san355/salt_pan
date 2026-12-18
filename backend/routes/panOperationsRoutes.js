const express = require('express');
const router = express.Router();
const authenticate = require('../middleware/auth');
const { requireRoles } = require('../middleware/rbac');
const { uploadPhoto } = require('../middleware/upload');
const ctrl = require('../controllers/panOperationsController');

router.use(authenticate);

router.get('/entries', requireRoles('SUPERVISOR', 'MANAGER', 'MD', 'PA', 'ADMIN'), ctrl.getPanEntries);
router.post('/upload-photo', requireRoles('SUPERVISOR', 'MANAGER', 'ADMIN'), uploadPhoto.single('photo'), (req, res) => {
  if (!req.file) return res.status(400).json({ success: false, message: 'No photo uploaded' });
  res.status(201).json({ success: true, data: { url: `/uploads/${req.file.filename}`, filename: req.file.filename } });
});
router.post('/entries', requireRoles('SUPERVISOR', 'MANAGER', 'ADMIN'), ctrl.submitPanEntry);
router.post('/entries/:id/review', requireRoles('MANAGER', 'ADMIN'), ctrl.reviewPanEntry);
router.get('/pipe-inspections', requireRoles('SUPERVISOR', 'MANAGER', 'MD', 'PA', 'ADMIN'), ctrl.listPipeInspections);
router.post('/pipe-inspections', requireRoles('SUPERVISOR'), ctrl.createPipeInspection);
router.patch('/pipe-inspections/:id/cleaned', requireRoles('SUPERVISOR'), ctrl.markPipeCleaned);
router.get('/alerts', requireRoles('SUPERVISOR', 'MANAGER', 'MD', 'PA', 'ADMIN'), ctrl.getAlerts);
router.post('/alerts/:alertId/acknowledge', requireRoles('SUPERVISOR', 'MANAGER', 'MD', 'PA', 'ADMIN'), ctrl.acknowledgeAlert);

module.exports = router;
