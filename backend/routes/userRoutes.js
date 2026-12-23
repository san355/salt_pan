const express = require('express');
const router = express.Router();
const authenticate = require('../middleware/auth');
const { requireRoles } = require('../middleware/rbac');
const validate = require('../middleware/validate');
const userController = require('../controllers/userController');
const {
  createUserSchema,
  updateUserSchema,
  adminResetPasswordSchema,
  panAssignmentsSchema,
} = require('../validations/authValidation');

router.use(authenticate);

router.get('/assignment-options', requireRoles('MANAGER', 'PA', 'MD'), userController.listSupervisorPanAssignments);
router.put('/:id/pan-assignments', requireRoles('MANAGER', 'PA', 'MD'), validate(panAssignmentsSchema), userController.updateSupervisorPanAssignments);
router.get('/', requireRoles('MD'), userController.listUsers);
router.post('/', requireRoles('MD'), validate(createUserSchema), userController.createUser);
router.put('/:id', requireRoles('MD'), validate(updateUserSchema), userController.updateUser);
router.delete('/:id', requireRoles('MD'), userController.deleteUser);
router.post('/:id/reset-password', requireRoles('MD'), validate(adminResetPasswordSchema), userController.adminResetPassword);

module.exports = router;
