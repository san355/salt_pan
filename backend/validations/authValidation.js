const { z } = require('zod');

const loginSchema = z.object({
  username: z.string().trim().min(2, 'Username or email is required'),
  password: z.string().min(4, 'Password is required'),
});

const refreshSchema = z.object({
  refreshToken: z.string().min(10, 'Refresh token is required'),
});

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Current password is required'),
  newPassword: z.string().min(8, 'New password must be at least 8 characters'),
});

const requestPasswordResetSchema = z.object({
  usernameOrEmail: z.string().trim().min(2, 'Username or email is required'),
  reason: z.string().trim().max(300).optional(),
});

const adminResetPasswordSchema = z.object({
  newPassword: z.string().min(8, 'New password must be at least 8 characters'),
  mustChangePassword: z.boolean().optional().default(true),
});

const createUserSchema = z.object({
  employeeId: z.number().int().positive().nullable().optional(),
  username: z.string().trim().min(3).max(60),
  email: z.string().trim().email().max(150).nullable().optional().or(z.literal('')),
  fullName: z.string().trim().min(2).max(120),
  password: z.string().min(8, 'Password must be at least 8 characters'),
  roleName: z.enum(['SUPERVISOR', 'MANAGER', 'MD', 'PA']),
  assignedSaltpanIds: z.array(z.number().int().positive()).optional().default([]),
});

const updateUserSchema = z.object({
  fullName: z.string().trim().min(2).max(120).optional(),
  email: z.string().trim().email().max(150).nullable().optional().or(z.literal('')),
  roleName: z.enum(['SUPERVISOR', 'MANAGER', 'MD', 'PA']).optional(),
  employeeId: z.number().int().positive().nullable().optional(),
  isActive: z.boolean().optional(),
  assignedSaltpanIds: z.array(z.number().int().positive()).optional(),
});

const panAssignmentsSchema = z.object({
  assignedSaltpanIds: z.array(z.number().int().positive()).refine(
    (ids) => new Set(ids).size === ids.length,
    'Pan assignments must be unique'
  ),
});

module.exports = {
  loginSchema,
  refreshSchema,
  changePasswordSchema,
  requestPasswordResetSchema,
  adminResetPasswordSchema,
  createUserSchema,
  updateUserSchema,
  panAssignmentsSchema,
};
