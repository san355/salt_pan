const express = require('express');
const router = express.Router();
const authenticate = require('../middleware/auth');
const { requireRoles } = require('../middleware/rbac');
const { uploadPhoto } = require('../middleware/upload');
const s3Service = require('../services/s3Service');
const ctrl = require('../controllers/panOperationsController');

router.use(authenticate);

router.get('/entries', requireRoles('SUPERVISOR', 'MANAGER', 'MD', 'PA', 'ADMIN'), ctrl.getPanEntries);
router.post('/upload-photo', requireRoles('SUPERVISOR', 'MANAGER', 'MD', 'ADMIN'), uploadPhoto.single('photo'), async (req, res, next) => {
  try {
    if (!req.file) return res.status(400).json({ success: false, message: 'No photo uploaded' });
    const folder = req.query.folder || req.body?.folder || 'density';
    const saltpanId = req.query.saltpanId || req.body?.saltpanId || null;
    const entryDate = req.query.entryDate || req.body?.entryDate || null;
    const kind = req.query.kind || req.body?.kind || 'photo';
    const uploaded = await s3Service.uploadBufferToS3({
      buffer: req.file.buffer,
      mimetype: req.file.mimetype,
      originalname: req.file.originalname,
      folder,
      saltpanId,
      entryDate,
      kind,
    });
    res.status(201).json({ success: true, data: uploaded });
  } catch (err) {
    next(err);
  }
});
router.post('/entries', requireRoles('SUPERVISOR', 'MANAGER', 'ADMIN'), ctrl.submitPanEntry);
router.post('/entries/:id/review', requireRoles('MANAGER', 'ADMIN'), ctrl.reviewPanEntry);
router.get('/pipe-inspections', requireRoles('SUPERVISOR', 'MANAGER', 'MD', 'PA', 'ADMIN'), ctrl.listPipeInspections);
router.post('/pipe-inspections', requireRoles('SUPERVISOR'), ctrl.createPipeInspection);
router.patch('/pipe-inspections/:id/cleaned', requireRoles('SUPERVISOR'), ctrl.markPipeCleaned);
router.get('/alerts', requireRoles('SUPERVISOR', 'MANAGER', 'MD', 'PA', 'ADMIN'), ctrl.getAlerts);
router.post('/alerts/:alertId/acknowledge', requireRoles('SUPERVISOR', 'MANAGER', 'MD', 'PA', 'ADMIN'), ctrl.acknowledgeAlert);

module.exports = router;
