const express = require('express');
const router = express.Router();
const authenticate = require('../middleware/auth');
const { requireRoles } = require('../middleware/rbac');
const validate = require('../middleware/validate');
const ctrl = require('../controllers/productWeighmentController');
const {
  productWeighmentCreateSchema,
  productWeighmentUpdateSchema,
  productPricingUpdateSchema,
} = require('../validations/salesValidation');

router.use(authenticate, requireRoles('SUPERVISOR', 'MANAGER', 'MD', 'PA', 'ADMIN'));

router.get('/weighments', ctrl.listProductWeighments);
router.post('/weighments', validate(productWeighmentCreateSchema), ctrl.createProductWeighment);
router.put('/weighments/:id', requireRoles('MANAGER', 'MD', 'ADMIN'), validate(productWeighmentUpdateSchema), ctrl.updateProductWeighment);
router.put('/:id/pricing', requireRoles('MANAGER', 'MD', 'ADMIN'), validate(productPricingUpdateSchema), ctrl.updateProductPricing);

module.exports = router;
