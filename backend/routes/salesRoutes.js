const express = require('express');
const router = express.Router();
const authenticate = require('../middleware/auth');
const { requireRoles } = require('../middleware/rbac');
const validate = require('../middleware/validate');
const ctrl = require('../controllers/salesController');
const { salesInvoiceCreateSchema } = require('../validations/salesValidation');

router.use(authenticate, requireRoles('MANAGER', 'MD', 'PA', 'ADMIN'));

router.get('/next-invoice', ctrl.getNextInvoiceNumber);
router.get('/customer-balance/:customerId', ctrl.getCustomerBalance);
router.get('/stock-availability', ctrl.getStockAvailability);
router.get('/invoices', ctrl.listSalesInvoices);
router.get('/invoices/:id', ctrl.getSalesInvoiceById);
router.get('/invoices/:id/pdf', ctrl.getSalesInvoicePdf);
router.post('/invoices', requireRoles('MANAGER', 'MD', 'ADMIN'), validate(salesInvoiceCreateSchema), ctrl.createSalesInvoice);
router.post('/invoices/:id/cancel', requireRoles('MANAGER', 'MD', 'ADMIN'), ctrl.cancelSalesInvoice);

module.exports = router;
