import { z } from 'zod';

export const loginSchema = z.object({
  username: z.string().trim().min(2, 'Enter username or email'),
  password: z.string().min(4, 'Password is required'),
});

export const dailyEntrySchema = z.object({
  entryDate: z.string().min(8, 'Date is required'),
  saltpanId: z.coerce.number().int().positive('Select a saltpan'),
  shift: z.enum(['DAY', 'MORNING', 'EVENING', 'NIGHT']),
  pansInOperation: z.coerce.number().int().min(0),
  rawSeawaterReceivedKL: z.coerce.number().min(0),
  waterLevelCm: z.coerce.number().min(0),
  brineDensityBe: z.coerce.number().min(0).max(45),
  gypsumFormationObserved: z.boolean().default(false),
  gypsumFormationRemarks: z.string().optional().nullable(),
  saltProductionMT: z.coerce.number().min(0),
  gypsumCollectedMT: z.coerce.number().min(0),
  weatherCondition: z.string().optional().nullable(),
  rainfallMm: z.coerce.number().min(0),
  waterLeakageNotes: z.string().optional().nullable(),
  pumpBreakdownNotes: z.string().optional().nullable(),
  labourIssuesNotes: z.string().optional().nullable(),
  maintenanceRequiredNotes: z.string().optional().nullable(),
  otherObservations: z.string().optional().nullable(),
  tomorrowsPlan: z.string().optional().nullable(),
});

export const waterTransferSchema = z.object({
  sourceType: z.enum(['RESERVOIR', 'SALTPAN']),
  sourceReservoirId: z.coerce.number().optional().nullable(),
  sourceSaltpanId: z.coerce.number().optional().nullable(),
  destinationSaltpanId: z.coerce.number().int().positive('Select destination saltpan'),
  transferQuantityKL: z.coerce.number().positive('Quantity must be > 0'),
  lossKL: z.coerce.number().min(0).default(0),
  waterLevelAfterCm: z.coerce.number().min(0).optional().nullable(),
  remarks: z.string().optional().nullable(),
});

export const densitySchema = z.object({
  readingDate: z.string().min(8),
  saltpanId: z.coerce.number().int().positive('Select saltpan'),
  readingTime: z.string().min(4),
  sessionType: z.enum(['MORNING', 'EVENING', 'CUSTOM']),
  densityBe: z.coerce.number().min(0).max(45),
  waterLevelCm: z.coerce.number().min(0),
  temperatureC: z.coerce.number().optional().nullable(),
  weatherCondition: z.string().optional().nullable(),
  remarks: z.string().optional().nullable(),
});

export const gypsumSchema = z.object({
  entryDate: z.string().min(8),
  saltpanId: z.coerce.number().optional().nullable(),
  crystallizerId: z.coerce.number().optional().nullable(),
  collectionArea: z.string().optional().nullable(),
  formationQuantityMT: z.coerce.number().min(0),
  collectedQuantityMT: z.coerce.number().min(0),
  qualityGrade: z.string().optional().nullable(),
  remarks: z.string().optional().nullable(),
});

export const saltProductionSchema = z.object({
  productionDate: z.string().min(8),
  saltpanId: z.coerce.number().int().positive('Select saltpan'),
  crystallizerId: z.coerce.number().optional().nullable(),
  productId: z.coerce.number().int().positive('Select product'),
  productionQuantityMT: z.coerce.number().min(0),
  harvestedQuantityMT: z.coerce.number().min(0),
  qualityGrade: z.string().optional().nullable(),
  targetQuantityMT: z.coerce.number().optional().nullable(),
  remarks: z.string().optional().nullable(),
});

export const dispatchSchema = z.object({
  dispatchDate: z.string().min(8),
  productId: z.coerce.number().int().positive('Select product'),
  saltpanId: z.coerce.number().optional().nullable(),
  customerId: z.coerce.number().int().positive('Select customer'),
  vehicleId: z.coerce.number().optional().nullable(),
  vehicleNumber: z.string().min(4, 'Vehicle number required'),
  driverName: z.string().optional().nullable(),
  driverPhone: z.string().optional().nullable(),
  weighmentSlipNo: z.string().optional().nullable(),
  grossWeightMT: z.coerce.number().min(0).optional().nullable(),
  tareWeightMT: z.coerce.number().min(0).optional().nullable(),
  quantityMT: z.coerce.number().positive('Quantity must be > 0'),
  ratePerMT: z.coerce.number().min(0),
  deliveryStatus: z.enum(['PENDING', 'DISPATCHED', 'IN_TRANSIT', 'DELIVERED']),
  remarks: z.string().optional().nullable(),
});

export const expenseSchema = z.object({
  expenseDate: z.string().min(8),
  categoryId: z.coerce.number().int().positive('Select category'),
  saltpanId: z.coerce.number().optional().nullable(),
  description: z.string().min(3, 'Description is required'),
  amount: z.coerce.number().positive('Amount must be > 0'),
  paymentMethod: z.enum(['CASH', 'BANK_TRANSFER', 'CHEQUE', 'UPI', 'OTHER']),
  referenceNumber: z.string().optional().nullable(),
  vendorName: z.string().optional().nullable(),
  remarks: z.string().optional().nullable(),
});
