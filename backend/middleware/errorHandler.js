const ApiError = require('../utils/apiError');
const config = require('../config/env');

function errorHandler(err, req, res, next) {
  let statusCode = err.statusCode || 500;
  let message = err.message || 'Internal Server Error';
  let details = err.details || null;

  // Map SQL Server constraint/driver errors cleanly
  if (err && (err.number === 2627 || err.number === 2601)) {
    statusCode = 409;
    message = 'A record with the same unique key or date/entity combination already exists.';
  } else if (err && err.number === 547) {
    statusCode = 400;
    message = 'Operation violates a database reference or value constraint.';
  } else if (err && err.name === 'RequestError' && statusCode === 500) {
    statusCode = 400;
    message = err.message || 'Database request error';
  }

  if (statusCode >= 500) {
    console.error('[Server Error]', err);
  }

  res.status(statusCode).json({
    success: false,
    message,
    details,
    ...(config.nodeEnv === 'development' && statusCode >= 500 ? { stack: err.stack } : {}),
  });
}

function notFoundHandler(req, res, next) {
  next(new ApiError(404, `Route not found: ${req.method} ${req.originalUrl}`));
}

module.exports = { errorHandler, notFoundHandler };
