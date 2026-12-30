const express = require('express');
const router = express.Router();
const authenticate = require('../middleware/auth');
const { requireRoles } = require('../middleware/rbac');
const ctrl = require('../controllers/tradeController');

router.use(authenticate, requireRoles('SUPERVISOR', 'MANAGER', 'MD', 'PA', 'ADMIN'));

// Purchase Orders
router.get('/pos/next-number', ctrl.getNextPoNumber);
router.get('/pos', ctrl.listPurchaseOrders);
router.post('/pos', requireRoles('MANAGER', 'MD', 'PA', 'ADMIN'), ctrl.createPurchaseOrder);

// Goods Receipt Notes (GRN)
router.get('/grns/next-number', ctrl.getNextGrnNumber);
router.get('/grns', ctrl.listGrns);
router.post('/grns', requireRoles('MANAGER', 'MD', 'PA', 'ADMIN'), ctrl.createGrn);
router.put('/grns/:id', requireRoles('MANAGER', 'MD', 'PA', 'ADMIN'), ctrl.updateGrn);

// Delivery Challans
router.get('/challans/next-number', ctrl.getNextChallanNumber);
router.get('/challans', ctrl.listDeliveryChallans);
router.post('/challans', requireRoles('MANAGER', 'MD', 'PA', 'ADMIN'), ctrl.createDeliveryChallan);
router.patch('/challans/:id/confirm', requireRoles('MANAGER', 'MD', 'PA', 'ADMIN'), ctrl.confirmDeliveryChallan);
router.patch('/challans/:id/invoiced', requireRoles('MANAGER', 'MD', 'PA', 'ADMIN'), ctrl.markChallanInvoiced);
router.get('/challans/:id/pdf', ctrl.downloadChallanPdf);

// Lorry Entries (Expenses module)
router.get('/lorry-entries', ctrl.listLorryEntries);
router.post('/lorry-entries', requireRoles('SUPERVISOR', 'MANAGER', 'MD', 'PA', 'ADMIN'), ctrl.createLorryEntry);
router.put('/lorry-entries/:id', requireRoles('SUPERVISOR', 'MANAGER', 'MD', 'PA', 'ADMIN'), ctrl.updateLorryEntry);
router.delete('/lorry-entries/:id', requireRoles('MANAGER', 'MD', 'PA', 'ADMIN'), ctrl.deleteLorryEntry);

module.exports = router;
