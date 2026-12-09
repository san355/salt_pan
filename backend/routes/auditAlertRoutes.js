const express = require('express');
const router = express.Router();
const authenticate = require('../middleware/auth');
const { requireRoles } = require('../middleware/rbac');
const auditCtrl = require('../controllers/auditController');
const iaCtrl = require('../controllers/issueAlertController');
const { runBackgroundChecks } = require('../services/schedulerService');

router.use(authenticate, requireRoles('SUPERVISOR', 'MANAGER', 'MD'));

// Audit Templates & Questions
router.get('/audits/templates', auditCtrl.listTemplates);
router.post('/audits/templates', requireRoles('MANAGER'), auditCtrl.createTemplate);
router.post('/audits/templates/:id/questions', requireRoles('MANAGER'), auditCtrl.addQuestionToTemplate);

// Weekly Audit Assignments & Execution
router.get('/audits/assignments', auditCtrl.listAssignments);
router.post('/audits/generate-weekly', requireRoles('MANAGER'), auditCtrl.generateWeekly);
router.get('/audits/assignments/:id/form', auditCtrl.getAssignmentForm);
router.post('/audits/assignments/:id/submit', requireRoles('SUPERVISOR'), auditCtrl.submitAudit);
router.post('/audits/assignments/:id/reopen', requireRoles('MANAGER'), auditCtrl.reopenAssignment);
router.post('/audits/records/:id/review', requireRoles('MANAGER'), auditCtrl.reviewAuditRecord);

// Issues & Corrective Workflow
router.get('/issues', iaCtrl.listIssues);
router.get('/issues/:id', iaCtrl.getIssueDetail);
router.post('/issues', requireRoles('SUPERVISOR'), iaCtrl.createIssue);
router.patch('/issues/:id/transition', requireRoles('SUPERVISOR', 'MANAGER'), iaCtrl.transitionIssue);

// Maintenance Tasks
router.get('/maintenance-tasks', iaCtrl.listMaintenanceTasks);
router.post('/maintenance-tasks', requireRoles('MANAGER'), iaCtrl.createMaintenanceTask);
router.patch('/maintenance-tasks/:id/status', requireRoles('SUPERVISOR', 'MANAGER'), iaCtrl.updateMaintenanceTaskStatus);

// Alerts & Delivery Retries
router.get('/alerts', requireRoles('MANAGER', 'MD'), iaCtrl.listAlerts);
router.post('/alerts/:id/acknowledge', requireRoles('MANAGER'), iaCtrl.acknowledgeAlert);
router.post('/alerts/run-checks', requireRoles('MANAGER'), async (req, res, next) => {
  try {
    await runBackgroundChecks();
    res.json({ success: true, message: 'Background audit, harvest & alert checks completed' });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
