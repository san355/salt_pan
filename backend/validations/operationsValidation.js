const { z } = require('zod');

const dailyEntrySchema = z.object({
  entryDate: z.string().min(8),
  saltpanId: z.coerce.number().int().positive(),
  shift: z.enum(['DAY', 'MORNING', 'EVENING', 'NIGHT']).optional().default('DAY'),
  pansInOperation: z.coerce.number().int().min(0).optional().default(1),
  rawSeawaterReceivedKL: z.coerce.number().min(0).optional().default(0),
  waterLevelCm: z.coerce.number().min(0).optional().default(0),
  brineDensityBe: z.coerce.number().min(0).max(45).optional().default(0),
  gypsumFormationObserved: z.boolean().optional().default(false),
  gypsumFormationRemarks: z.string().trim().max(300).nullable().optional(),
  saltProductionMT: z.coerce.number().min(0).optional().default(0),
  gypsumCollectedMT: z.coerce.number().min(0).optional().default(0),
  weatherCondition: z.string().trim().max(60).nullable().optional(),
  rainfallMm: z.coerce.number().min(0).optional().default(0),
  waterLeakageNotes: z.string().trim().max(300).nullable().optional(),
  pumpBreakdownNotes: z.string().trim().max(300).nullable().optional(),
  labourIssuesNotes: z.string().trim().max(300).nullable().optional(),
  maintenanceRequiredNotes: z.string().trim().max(300).nullable().optional(),
  otherObservations: z.string().trim().max(500).nullable().optional(),
  tomorrowsPlan: z.string().trim().max(500).nullable().optional(),
  submitImmediately: z.boolean().optional().default(true),
  idempotencyKey: z.string().trim().max(80).nullable().optional(),
});

const waterEntrySchema = z.object({
  entryDate: z.string().min(8),
  reservoirId: z.coerce.number().int().positive().nullable().optional(),
  saltpanId: z.coerce.number().int().positive().nullable().optional(),
  openingBalanceKL: z.coerce.number().min(0).optional(),
  intakeKL: z.coerce.number().min(0).optional().default(0),
  outflowKL: z.coerce.number().min(0).optional().default(0),
  lossKL: z.coerce.number().min(0).optional().default(0),
  waterLevelCm: z.coerce.number().min(0).optional().default(0),
  remarks: z.string().trim().max(400).nullable().optional(),
  idempotencyKey: z.string().trim().max(80).nullable().optional(),
}).refine((d) => d.reservoirId || d.saltpanId, {
  message: 'Either reservoirId or saltpanId is required',
});

const waterTransferSchema = z.object({
  transferDateTime: z.string().optional(),
  sourceType: z.enum(['RESERVOIR', 'SALTPAN']),
  sourceReservoirId: z.coerce.number().int().positive().nullable().optional(),
  sourceSaltpanId: z.coerce.number().int().positive().nullable().optional(),
  destinationSaltpanId: z.coerce.number().int().positive(),
  transferQuantityKL: z.coerce.number().positive(),
  lossKL: z.coerce.number().min(0).optional().default(0),
  waterLevelAfterCm: z.coerce.number().min(0).nullable().optional(),
  remarks: z.string().trim().max(400).nullable().optional(),
  idempotencyKey: z.string().trim().max(80).nullable().optional(),
}).refine((d) => (d.sourceType === 'RESERVOIR' ? !!d.sourceReservoirId : !!d.sourceSaltpanId), {
  message: 'Source reservoir or saltpan is required for selected sourceType',
}).refine((d) => d.sourceType !== 'SALTPAN' || d.sourceSaltpanId !== d.destinationSaltpanId, {
  message: 'Source and destination saltpan cannot be the same',
});

const densityReadingSchema = z.object({
  readingDate: z.string().min(8),
  saltpanId: z.coerce.number().int().positive(),
  readingTime: z.string().min(4).max(10),
  sessionType: z.enum(['MORNING', 'EVENING', 'CUSTOM']).optional().default('MORNING'),
  morningDensityBe: z.coerce.number().min(0).max(45).nullable().optional(),
  eveningDensityBe: z.coerce.number().min(0).max(45).nullable().optional(),
  densityBe: z.coerce.number().min(0).max(45),
  waterLevelCm: z.coerce.number().min(0),
  temperatureC: z.coerce.number().min(-10).max(70).nullable().optional(),
  weatherCondition: z.string().trim().max(60).nullable().optional(),
  remarks: z.string().trim().max(400).nullable().optional(),
});

const weatherLogSchema = z.object({
  logDate: z.string().min(8),
  saltpanId: z.coerce.number().int().positive().nullable().optional(),
  rainfallMm: z.coerce.number().min(0).optional().default(0),
  temperatureMinC: z.coerce.number().nullable().optional(),
  temperatureMaxC: z.coerce.number().nullable().optional(),
  humidityPct: z.coerce.number().min(0).max(100).nullable().optional(),
  windSpeedKmh: z.coerce.number().min(0).nullable().optional(),
  weatherCondition: z.string().trim().min(2).max(60),
  remarks: z.string().trim().max(400).nullable().optional(),
});

const gypsumEntrySchema = z.object({
  entryDate: z.string().min(8),
  saltpanId: z.coerce.number().int().positive().nullable().optional(),
  crystallizerId: z.coerce.number().int().positive().nullable().optional(),
  collectionArea: z.string().trim().max(120).nullable().optional(),
  formationQuantityMT: z.coerce.number().min(0).optional().default(0),
  collectedQuantityMT: z.coerce.number().min(0),
  qualityGrade: z.string().trim().max(40).nullable().optional(),
  remarks: z.string().trim().max(400).nullable().optional(),
  idempotencyKey: z.string().trim().max(80).nullable().optional(),
}).refine((d) => d.saltpanId || d.crystallizerId || d.collectionArea, {
  message: 'Specify saltpan, crystallizer, or collection area',
});

const saltProductionSchema = z.object({
  productionDate: z.string().min(8),
  saltpanId: z.coerce.number().int().positive(),
  crystallizerId: z.coerce.number().int().positive().nullable().optional(),
  productId: z.coerce.number().int().positive().optional(),
  productionQuantityMT: z.coerce.number().min(0),
  harvestedQuantityMT: z.coerce.number().min(0).optional().default(0),
  qualityGrade: z.string().trim().max(40).nullable().optional(),
  targetQuantityMT: z.coerce.number().min(0).nullable().optional(),
  remarks: z.string().trim().max(400).nullable().optional(),
  idempotencyKey: z.string().trim().max(80).nullable().optional(),
});

const productionTargetSchema = z.object({
  targetYear: z.coerce.number().int().min(2020).max(2100),
  targetMonth: z.coerce.number().int().min(1).max(12),
  saltpanId: z.coerce.number().int().positive().nullable().optional(),
  productId: z.coerce.number().int().positive(),
  targetQuantityMT: z.coerce.number().positive(),
  remarks: z.string().trim().max(300).nullable().optional(),
});

const attendanceSchema = z.object({
  attendanceDate: z.string().min(8),
  saltpanId: z.coerce.number().int().positive(),
  shift: z.enum(['DAY', 'MORNING', 'EVENING', 'NIGHT']).optional().default('DAY'),
  records: z.array(z.object({
    employeeId: z.coerce.number().int().positive(),
    attendanceStatus: z.enum(['PRESENT', 'ABSENT', 'HALF_DAY']),
    workDescription: z.string().trim().max(300).nullable().optional(),
    remarks: z.string().trim().max(300).nullable().optional(),
  })).min(1),
});

const workAllocationSchema = z.object({
  allocationDate: z.string().min(8),
  employeeId: z.coerce.number().int().positive(),
  saltpanId: z.coerce.number().int().positive(),
  shift: z.enum(['DAY', 'MORNING', 'EVENING', 'NIGHT']).optional().default('DAY'),
  taskTitle: z.string().trim().min(2).max(120),
  workDescription: z.string().trim().max(400).nullable().optional(),
});

const maintenanceSchema = z.object({
  equipmentId: z.coerce.number().int().positive(),
  saltpanId: z.coerce.number().int().positive().nullable().optional(),
  maintenanceType: z.enum(['PREVENTIVE', 'CORRECTIVE', 'EMERGENCY']),
  requestDate: z.string().min(8),
  issueDescription: z.string().trim().min(3).max(500),
  assignedTechnician: z.string().trim().max(120).nullable().optional(),
  repairCost: z.coerce.number().min(0).optional().default(0),
  downtimeHours: z.coerce.number().min(0).optional().default(0),
  completionDate: z.string().nullable().optional(),
  status: z.enum(['PENDING', 'IN_PROGRESS', 'COMPLETED']).optional().default('PENDING'),
  remarks: z.string().trim().max(400).nullable().optional(),
});

const breakdownSchema = z.object({
  equipmentId: z.coerce.number().int().positive(),
  saltpanId: z.coerce.number().int().positive().nullable().optional(),
  breakdownDate: z.string().optional(),
  problemDescription: z.string().trim().min(3).max(500),
  severity: z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']).optional().default('MEDIUM'),
  assignedTechnician: z.string().trim().max(120).nullable().optional(),
  estimatedDowntimeHours: z.coerce.number().min(0).nullable().optional(),
  actualDowntimeHours: z.coerce.number().min(0).optional().default(0),
  repairCost: z.coerce.number().min(0).optional().default(0),
  completionDate: z.string().nullable().optional(),
  resolutionNotes: z.string().trim().max(500).nullable().optional(),
  status: z.enum(['OPEN', 'IN_PROGRESS', 'RESOLVED']).optional().default('OPEN'),
});

const machineCreateSchema = z.object({
  machineCode: z.string().trim().max(60).nullable().optional(),
  machineName: z.string().trim().min(2).max(150),
  purchaseDate: z.string().min(8, 'Bought date is required'),
  purchaseCost: z.coerce.number().min(0, 'Cost must be 0 or greater'),
  purchasedFrom: z.string().trim().max(150).nullable().optional().default('Master Entry'),
  maintenanceIntervalHours: z.coerce.number().int().min(0).optional().default(0),
  maintenanceIntervalDays: z.coerce.number().int().min(0).optional().default(0),
  lastMaintenanceDate: z.string().nullable().optional(),
  nextMaintenanceDate: z.string().nullable().optional(),
  maintenanceCost: z.coerce.number().min(0).optional().default(0),
  machineType: z.string().trim().max(60).optional().default('GENERAL'),
  location: z.string().trim().max(150).nullable().optional(),
  totalCount: z.coerce.number().int().min(1).optional().default(1),
  remarks: z.string().trim().max(400).nullable().optional(),
});

const machineTypeSchema = z.object({
  typeName: z.string().trim().min(2, 'Machine type name is required').max(120),
  substituteCount: z.coerce.number().int().min(0, 'Substitute count must be 0 or greater').default(0),
  description: z.string().trim().max(300).nullable().optional(),
});

const markMachineMaintainedSchema = z.object({
  maintainedDate: z.string().min(8).optional(),
  nextMaintenanceDate: z.string().nullable().optional(),
  repairCost: z.coerce.number().min(0).optional().default(0),
  assignedTechnician: z.string().trim().max(120).nullable().optional(),
  remarks: z.string().trim().max(400).nullable().optional(),
});

const machineStatusLogSchema = z.object({
  machineId: z.coerce.number().int().positive(),
  saltpanId: z.coerce.number().int().positive().nullable().optional(),
  entryDate: z.string().min(8).optional(),
  inUseCount: z.coerce.number().int().min(0),
  notInUseCount: z.coerce.number().int().min(0),
  issueNotWorkingCount: z.coerce.number().int().min(0),
  issueDetails: z.string().trim().max(1000).nullable().optional(),
  givenForRepairCount: z.coerce.number().int().min(0).optional().default(0),
  repairCost: z.coerce.number().min(0).optional().default(0),
  vendorOrTechnician: z.string().trim().max(150).nullable().optional(),
  repairStatus: z.enum(['NONE', 'IN_REPAIR', 'PARTIALLY_REPAIRED', 'COMPLETED']).optional().default('NONE'),
  expectedReturnDate: z.string().nullable().optional(),
  operatingHoursLogged: z.coerce.number().min(0).optional().default(0),
  remarks: z.string().trim().max(500).nullable().optional(),
}).refine((d) => d.issueNotWorkingCount === 0 || (d.issueDetails && d.issueDetails.trim().length >= 3), {
  message: 'Please enter issue details when machines have an issue / are not working',
  path: ['issueDetails'],
});

const stockAdjustSchema = z.object({
  productId: z.coerce.number().int().positive(),
  saltpanId: z.coerce.number().int().positive().nullable().optional(),
  adjustmentType: z.enum(['PURCHASE_RECEIPT', 'ADJUSTMENT_IN', 'ADJUSTMENT_OUT']),
  quantityMT: z.coerce.number().positive(),
  reason: z.string().trim().min(3).max(400),
  idempotencyKey: z.string().trim().max(80).nullable().optional(),
});

const openingStockSchema = z.object({
  productId: z.coerce.number().int().positive(),
  openingStockMT: z.coerce.number().min(0, 'Opening stock must be 0 or greater'),
  mode: z.enum(['SET', 'ADD']).optional().default('SET'),
  takenDate: z.string().nullable().optional(),
  areaLocation: z.string().trim().max(100).nullable().optional(),
  plotName: z.string().trim().max(150).nullable().optional(),
  saltpanId: z.coerce.number().int().positive().nullable().optional(),
  reason: z.string().trim().max(400).optional().default('Master Opening Stock Entry'),
});

const dispatchSchema = z.object({
  dispatchDate: z.string().min(8),
  productId: z.coerce.number().int().positive(),
  saltpanId: z.coerce.number().int().positive().nullable().optional(),
  customerId: z.coerce.number().int().positive(),
  vehicleId: z.coerce.number().int().positive().nullable().optional(),
  vehicleNumber: z.string().trim().min(4).max(30),
  driverName: z.string().trim().max(100).nullable().optional(),
  driverPhone: z.string().trim().max(25).nullable().optional(),
  weighmentSlipNo: z.string().trim().max(50).nullable().optional(),
  grossWeightMT: z.coerce.number().min(0).nullable().optional(),
  tareWeightMT: z.coerce.number().min(0).nullable().optional(),
  quantityMT: z.coerce.number().positive(),
  ratePerMT: z.coerce.number().min(0),
  deliveryStatus: z.enum(['PENDING', 'DISPATCHED', 'IN_TRANSIT', 'DELIVERED']).optional().default('DISPATCHED'),
  remarks: z.string().trim().max(400).nullable().optional(),
  idempotencyKey: z.string().trim().max(80).nullable().optional(),
});

const expenseSchema = z.object({
  expenseDate: z.string().min(8),
  categoryId: z.coerce.number().int().positive(),
  saltpanId: z.coerce.number().int().positive().nullable().optional(),
  description: z.string().trim().min(3).max(400),
  amount: z.coerce.number().positive(),
  paymentMethod: z.enum(['CASH', 'BANK_TRANSFER', 'CHEQUE', 'UPI', 'OTHER']),
  referenceNumber: z.string().trim().max(80).nullable().optional(),
  vendorName: z.string().trim().max(120).nullable().optional(),
  remarks: z.string().trim().max(400).nullable().optional(),
  idempotencyKey: z.string().trim().max(80).nullable().optional(),
});

module.exports = {
  dailyEntrySchema,
  waterEntrySchema,
  waterTransferSchema,
  densityReadingSchema,
  weatherLogSchema,
  gypsumEntrySchema,
  saltProductionSchema,
  productionTargetSchema,
  attendanceSchema,
  workAllocationSchema,
  maintenanceSchema,
  breakdownSchema,
  machineCreateSchema,
  machineTypeSchema,
  markMachineMaintainedSchema,
  machineStatusLogSchema,
  stockAdjustSchema,
  openingStockSchema,
  dispatchSchema,
  expenseSchema,
};
