const express = require('express');
const router = express.Router();
const authenticate = require('../middleware/auth');
const { requireRoles } = require('../middleware/rbac');
const ctrl = require('../controllers/locationPlotController');

router.use(authenticate, requireRoles('SUPERVISOR', 'MANAGER', 'MD'));

router.get('/', ctrl.listLocationPlots);
router.get('/invalid-alerts', ctrl.listInvalidPlotAlerts);
router.put('/:plotId', requireRoles('SUPERVISOR'), ctrl.updateLocationPlot);
router.post('/entries', requireRoles('SUPERVISOR'), ctrl.savePlotEntry);
router.delete('/entries/:entryId', requireRoles('SUPERVISOR'), ctrl.deletePlotEntry);

module.exports = router;
