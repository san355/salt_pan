const express = require('express');
const router = express.Router();
const authenticate = require('../middleware/auth');
const { requireRoles } = require('../middleware/rbac');
const validate = require('../middleware/validate');
const ctrl = require('../controllers/mdAiController');

router.use(authenticate, requireRoles('MD'));

router.get('/suggestions', ctrl.getSuggestions);
router.post('/ask', validate(ctrl.askSchema), ctrl.askQuestion);

module.exports = router;
