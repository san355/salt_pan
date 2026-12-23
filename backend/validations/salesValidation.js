const { z } = require('zod');

const salesItemSchema = z.object({
  siteId: z.coerce.number().int().positive().nullable().optional(),
  siteName: z.string().trim().max(150).nullable().optional().default(''),
  productId: z.coerce.number().int().positive(),
  quantityMT: z.coerce.number().positive('Quantity (MT) must be greater than 0'),
  sellingRate: z.coerce.number().min(0, 'Selling rate must be 0 or greater'),
});

const salesInvoiceCreateSchema = z.object({
  invoiceDate: z.string().min(8),
  customerId: z.coerce.number().int().positive(),
  customerGSTIN: z.string().trim().max(30).nullable().optional(),
  siteName: z.string().trim().max(150).nullable().optional(),
  cashBankAccount: z.string().trim().max(120).nullable().optional(),
  salesAccount: z.string().trim().max(120).nullable().optional(),
  paymentMode: z.enum(['CASH', 'BANK', 'UPI']).optional().default('CASH'),
  lorryNumber: z.string().trim().max(40).nullable().optional(),
  driverContact: z.string().trim().max(30).nullable().optional(),
  lorrySet: z.string().trim().max(60).nullable().optional(),
  lorryEmptyInCount: z.coerce.number().int().min(0).optional().default(0),
  stockLorryOutCount: z.coerce.number().int().min(0).optional().default(0),
  unloadingPoint: z.string().trim().max(200).nullable().optional(),
  freightCharges: z.coerce.number().min(0).optional().default(0),
  loadingCharges: z.coerce.number().min(0).optional().default(0),
  discountAmount: z.coerce.number().min(0).optional().default(0),
  hidePrevBalanceInBill: z.boolean().optional().default(false),
  advanceAmount: z.coerce.number().min(0).optional().default(0),
  paidAmount: z.coerce.number().min(0).optional().default(0),
  remarks: z.string().trim().max(500).nullable().optional(),
  idempotencyKey: z.string().trim().max(80).nullable().optional(),
  items: z.array(salesItemSchema).min(1, 'At least one product row is required'),
});

const productWeighmentCreateSchema = z.object({
  entryDate: z.string().min(8).optional(),
  weighedAt: z.string().nullable().optional(),
  siteId: z.coerce.number().int().positive().nullable().optional(),
  siteName: z.string().trim().max(150).nullable().optional().default(''),
  plotId: z.coerce.number().int().positive().nullable().optional(),
  areaPlotLabel: z.string().trim().min(1, 'Area / Plot is required').max(150),
  saltpanId: z.coerce.number().int().positive(),
  productId: z.coerce.number().int().positive(),
  comPort: z.string().trim().max(30).optional().default('COM7'),
  baudRate: z.coerce.number().int().positive().optional().default(9600),
  rawSerialLine: z.string().trim().min(1, 'Real serial weighing machine packet is required').max(200),
  weightKg: z.coerce.number().positive('Captured scale weight (KG) must be greater than 0'),
  ratePerMT: z.coerce.number().min(0, 'Rate per MT must be 0 or greater'),
  captureSource: z.literal('SERIAL_SCALE').optional().default('SERIAL_SCALE'),
  remarks: z.string().trim().max(400).nullable().optional(),
});

const productWeighmentUpdateSchema = z.object({
  weightKg: z.coerce.number().positive('Weight (KG) must be greater than 0'),
  ratePerMT: z.coerce.number().min(0, 'Rate per MT must be 0 or greater'),
  siteId: z.coerce.number().int().positive().nullable().optional(),
  siteName: z.string().trim().max(150).nullable().optional().default(''),
  plotId: z.coerce.number().int().positive().nullable().optional(),
  areaPlotLabel: z.string().trim().min(1).max(150),
  saltpanId: z.coerce.number().int().positive(),
  productId: z.coerce.number().int().positive(),
  remarks: z.string().trim().max(400).nullable().optional(),
  editReason: z.string().trim().min(3, 'Audit reason (min 3 characters) is required for editing').max(400),
});

const productPricingUpdateSchema = z.object({
  standardRatePerMT: z.coerce.number().min(0),
  gstRatePct: z.coerce.number().min(0).max(100),
});

module.exports = {
  salesInvoiceCreateSchema,
  productWeighmentCreateSchema,
  productWeighmentUpdateSchema,
  productPricingUpdateSchema,
};
