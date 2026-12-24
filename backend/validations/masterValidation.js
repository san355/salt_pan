const { z } = require('zod');

const saltpanSchema = z.object({
  panNumber: z.string().trim().min(2).max(30),
  panName: z.string().trim().min(2).max(120),
  areaAcres: z.coerce.number().positive().optional(),
  areaHectares: z.coerce.number().positive().optional(),
  panType: z.enum(['EVAPORATION', 'CRYSTALLIZER', 'COMBINED']),
  capacityKL: z.coerce.number().min(0),
  currentWaterLevelCm: z.coerce.number().min(0).optional().default(0),
  currentWaterVolKL: z.coerce.number().min(0).optional().default(0),
  location: z.string().trim().min(2).max(150),
  status: z.enum(['ACTIVE', 'MAINTENANCE', 'INACTIVE']).optional().default('ACTIVE'),
  openingDate: z.string().min(8),
  remarks: z.string().trim().max(500).nullable().optional(),
  assignedSupervisorIds: z.array(z.number().int().positive()).optional(),
}).refine((d) => d.areaAcres || d.areaHectares, {
  message: 'Either areaAcres or areaHectares must be provided',
});

const reservoirSchema = z.object({
  reservoirCode: z.string().trim().min(2).max(30),
  reservoirName: z.string().trim().min(2).max(120),
  capacityKL: z.coerce.number().positive(),
  currentWaterLevelCm: z.coerce.number().min(0).optional().default(0),
  currentVolumeKL: z.coerce.number().min(0).optional().default(0),
  location: z.string().trim().min(2).max(150),
  status: z.enum(['ACTIVE', 'MAINTENANCE', 'INACTIVE']).optional().default('ACTIVE'),
});

const crystallizerSchema = z.object({
  crystallizerCode: z.string().trim().min(2).max(30),
  saltpanId: z.coerce.number().int().positive(),
  name: z.string().trim().min(2).max(120),
  areaAcres: z.coerce.number().positive().optional(),
  areaHectares: z.coerce.number().positive().optional(),
  capacityMT: z.coerce.number().min(0),
  status: z.enum(['ACTIVE', 'MAINTENANCE', 'INACTIVE']).optional().default('ACTIVE'),
}).refine((d) => d.areaAcres || d.areaHectares, {
  message: 'Either areaAcres or areaHectares must be provided',
});

const employeeSchema = z.object({
  employeeCode: z.string().trim().min(2).max(30),
  name: z.string().trim().min(2).max(120),
  department: z.string().trim().min(2).max(80),
  designation: z.string().trim().min(2).max(80),
  employmentType: z.enum(['PERMANENT', 'CONTRACT', 'OPERATOR']),
  contactNumber: z.string().trim().max(20).nullable().optional(),
  location: z.string().trim().max(150).nullable().optional(),
  saltpanId: z.coerce.number().int().positive().nullable().optional(),
  wageRate: z.coerce.number().min(0),
  joiningDate: z.string().min(8),
  status: z.enum(['ACTIVE', 'ON_LEAVE', 'INACTIVE']).optional().default('ACTIVE'),
});

const equipmentSchema = z.object({
  equipmentCode: z.string().trim().min(2).max(30),
  equipmentType: z.enum(['PUMP', 'MOTOR', 'PIPELINE', 'VALVE', 'OTHER']),
  equipmentName: z.string().trim().min(2).max(120),
  saltpanId: z.coerce.number().int().positive().nullable().optional(),
  reservoirId: z.coerce.number().int().positive().nullable().optional(),
  location: z.string().trim().min(2).max(150),
  installationDate: z.string().nullable().optional(),
  status: z.enum(['WORKING', 'UNDER_MAINTENANCE', 'BREAKDOWN', 'RETIRED']).optional().default('WORKING'),
});

const productSchema = z.object({
  productCode: z.string().trim().max(30).optional().default(''),
  productName: z.string().trim().min(1).max(100),
  unit: z.string().trim().min(1).max(20).optional().default('MT'),
  category: z.string().trim().min(1).max(60),
  stockTrackingEnabled: z.boolean().optional().default(true),
  reorderLevelMT: z.coerce.number().min(0).optional().default(50),
  status: z.enum(['ACTIVE', 'INACTIVE']).optional().default('ACTIVE'),
});

const customerSchema = z.object({
  customerCode: z.string().trim().min(2).max(30),
  customerName: z.string().trim().min(2).max(150),
  contactPerson: z.string().trim().max(100).nullable().optional(),
  phone: z.string().trim().max(25).nullable().optional(),
  address: z.string().trim().max(300).nullable().optional(),
  location: z.string().trim().min(2).max(120),
  status: z.enum(['ACTIVE', 'INACTIVE']).optional().default('ACTIVE'),
});

const vehicleSchema = z.object({
  vehicleNumber: z.string().trim().min(4).max(30),
  vehicleType: z.string().trim().min(2).max(50),
  driverName: z.string().trim().max(100).nullable().optional(),
  driverPhone: z.string().trim().max(25).nullable().optional(),
  capacityMT: z.coerce.number().positive(),
  transporterName: z.string().trim().max(120).nullable().optional(),
  status: z.enum(['ACTIVE', 'MAINTENANCE', 'INACTIVE']).optional().default('ACTIVE'),
});

const statusToggleSchema = z.object({
  isActive: z.boolean(),
  status: z.string().trim().max(30).optional(),
});

const settingUpdateSchema = z.object({
  settings: z.array(z.object({
    settingKey: z.string().trim().min(1).max(80),
    settingValue: z.string().max(500),
  })).min(1),
});

module.exports = {
  saltpanSchema,
  reservoirSchema,
  crystallizerSchema,
  employeeSchema,
  equipmentSchema,
  productSchema,
  customerSchema,
  vehicleSchema,
  statusToggleSchema,
  settingUpdateSchema,
};
