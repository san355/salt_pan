const ApiError = require('../utils/apiError');
const { ROLES } = require('../models/constants');

/**
 * Require one of the specified roles.
 * @param  {...string} allowedRoles
 */
function requireRoles(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user) {
      return next(new ApiError(401, 'Authentication required'));
    }
    if (!allowedRoles.includes(req.user.role)) {
      return next(new ApiError(403, `Access denied for role ${req.user.role}`));
    }
    return next();
  };
}

/**
 * Enforce object-level saltpan assignment for SUPERVISOR (and optionally MANAGER if restricted).
 * MD has access to all saltpans.
 */
function hasSaltpanAccess(user, saltpanId) {
  if (!user) return false;
  if (user.role === ROLES.MD || user.role === ROLES.ADMIN || user.role === ROLES.PA) return true;
  if (!saltpanId) return user.role !== ROLES.SUPERVISOR;
  if (user.role === ROLES.MANAGER) return true;
  return user.assignedSaltpanIds.includes(Number(saltpanId));
}

function enforceSaltpanAccess(getSaltpanIdFn) {
  return (req, res, next) => {
    const saltpanId = getSaltpanIdFn(req);
    if (!hasSaltpanAccess(req.user, saltpanId)) {
      return next(new ApiError(403, 'You do not have access to this saltpan'));
    }
    return next();
  };
}

/**
 * Build SQL filter clause for saltpan scope based on user role & assignments.
 */
function getSaltpanScopeFilter(user, columnAlias = 'SaltpanId') {
  if (!user || user.role === ROLES.MD || user.role === ROLES.MANAGER || user.role === ROLES.ADMIN || user.role === ROLES.PA) {
    return { clause: '1=1', ids: [] };
  }
  if (user.assignedSaltpanIds.length === 0) {
    return { clause: '1=0', ids: [] };
  }
  const safeIds = user.assignedSaltpanIds.map((id) => parseInt(id, 10)).filter((n) => !Number.isNaN(n));
  if (safeIds.length === 0) return { clause: '1=0', ids: [] };
  return { clause: `${columnAlias} IN (${safeIds.join(',')})`, ids: safeIds };
}

module.exports = {
  requireRoles,
  hasSaltpanAccess,
  enforceSaltpanAccess,
  getSaltpanScopeFilter,
};
