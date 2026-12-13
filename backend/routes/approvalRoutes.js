const express = require('express');
const router = express.Router();
const authenticate = require('../middleware/auth');
const { requireRoles } = require('../middleware/rbac');
const ctrl = require('../controllers/approvalController');

router.use(authenticate, requireRoles('SUPERVISOR', 'MANAGER', 'MD', 'PA'));

router.get('/', requireRoles('SUPERVISOR', 'MANAGER', 'MD', 'PA'), ctrl.listApprovals);
router.get('/pending', requireRoles('SUPERVISOR', 'MANAGER', 'MD', 'PA'), ctrl.listPendingApprovals);
router.get('/:id', requireRoles('SUPERVISOR', 'MANAGER', 'MD', 'PA'), ctrl.getApprovalDetail);
router.post('/:id/approve', requireRoles('MANAGER'), ctrl.approveRecord);
router.post('/:id/reject', requireRoles('MANAGER'), ctrl.rejectRecord);
router.post('/correction-request', requireRoles('SUPERVISOR'), ctrl.requestCorrection);
router.post('/:id/authorize-correction', requireRoles('MANAGER'), ctrl.authorizeCorrection);

module.exports = router;
