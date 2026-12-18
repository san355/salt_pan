const express = require('express');
const router = express.Router();
const authenticate = require('../middleware/auth');
const ctrl = require('../controllers/auditNotificationController');

router.use(authenticate);

router.get('/notifications', ctrl.listNotifications);
router.patch('/notifications/:id/read', ctrl.markNotificationRead);
router.delete('/notifications/:id', ctrl.deleteNotification);
router.post('/notifications/read-all', ctrl.markAllNotificationsRead);

module.exports = router;
