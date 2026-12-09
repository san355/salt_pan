const express = require('express');
const router = express.Router();
const authenticate = require('../middleware/auth');
const validate = require('../middleware/validate');
const { authLimiter } = require('../middleware/rateLimiter');
const authController = require('../controllers/authController');
const {
  loginSchema,
  refreshSchema,
  changePasswordSchema,
  requestPasswordResetSchema,
} = require('../validations/authValidation');

router.post('/login', authLimiter, validate(loginSchema), authController.login);
router.post('/refresh', validate(refreshSchema), authController.refresh);
router.post('/logout', authenticate, authController.logout);
router.get('/me', authenticate, authController.me);
router.post('/change-password', authenticate, validate(changePasswordSchema), authController.changePassword);
router.post('/request-password-reset', authLimiter, validate(requestPasswordResetSchema), authController.requestPasswordReset);
router.get('/login-history', authenticate, authController.getLoginHistory);

module.exports = router;
