const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');
const swaggerUi = require('swagger-ui-express');

const config = require('./config/env');
const { getPool, closePool } = require('./config/db');
const swaggerSpec = require('./config/swagger');
const { apiLimiter } = require('./middleware/rateLimiter');
const { UPLOAD_ROOT } = require('./middleware/upload');
const { errorHandler, notFoundHandler } = require('./middleware/errorHandler');

// Routes
const authRoutes = require('./routes/authRoutes');
const userRoutes = require('./routes/userRoutes');
const masterRoutes = require('./routes/masterRoutes');
const dailyEntriesRoutes = require('./routes/dailyEntriesRoutes');
const waterRoutes = require('./routes/waterRoutes');
const densityRoutes = require('./routes/densityRoutes');
const productionRoutes = require('./routes/productionRoutes');
const labourRoutes = require('./routes/labourRoutes');
const machineryRoutes = require('./routes/machineryRoutes');
const inventoryRoutes = require('./routes/inventoryRoutes');
const expenseRoutes = require('./routes/expenseRoutes');
const approvalRoutes = require('./routes/approvalRoutes');
const auditNotificationRoutes = require('./routes/auditNotificationRoutes');
const reportRoutes = require('./routes/reportRoutes');
const dashboardRoutes = require('./routes/dashboardRoutes');
const locationPlotRoutes = require('./routes/locationPlotRoutes');
const auditAlertRoutes = require('./routes/auditAlertRoutes');
const fieldRoutes = require('./routes/fieldRoutes');
const monitoringRoutes = require('./routes/monitoringRoutes');
const panTargetRoutes = require('./routes/panTargetRoutes');
const panOperationsRoutes = require('./routes/panOperationsRoutes');
const crystallizerCycleRoutes = require('./routes/crystallizerCycleRoutes');
const saltHarvestRoutes = require('./routes/saltHarvestRoutes');
const tradeRoutes = require('./routes/tradeRoutes');
const mdAiRoutes = require('./routes/mdAiRoutes');
const salesRoutes = require('./routes/salesRoutes');
const productWeighmentRoutes = require('./routes/productWeighmentRoutes');
const { startBackgroundScheduler, stopBackgroundScheduler } = require('./services/schedulerService');
const { startReminderScheduler } = require('./services/reminderScheduler');

const app = express();

// Trust reverse proxy headers in production (HTTPS termination via Nginx/IIS)
app.set('trust proxy', 1);

// Security & HTTP middleware
app.use(helmet({
  contentSecurityPolicy: config.nodeEnv === 'production' ? undefined : false,
  crossOriginResourcePolicy: { policy: 'cross-origin' },
}));

const allowedOrigins = config.corsOrigin.split(',').map((o) => o.trim()).filter(Boolean);
app.use(cors({
  origin: (origin, callback) => {
    if (!origin || allowedOrigins.includes(origin) || allowedOrigins.includes('*')) {
      return callback(null, true);
    }
    return callback(new Error('CORS origin not allowed'));
  },
  credentials: true,
}));

app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true }));
app.use('/uploads', express.static(UPLOAD_ROOT));
app.use('/uploads/field-photos', express.static(UPLOAD_ROOT));
app.get('/api/s3-image', async (req, res, next) => {
  try {
    const s3Service = require('./services/s3Service');
    const obj = await s3Service.getObjectFromS3(req.query.key || '');
    if (!obj) return res.status(404).json({ success: false, message: 'Image not found' });
    res.setHeader('Content-Type', obj.contentType || 'image/jpeg');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    return res.send(obj.buffer);
  } catch (err) {
    return next(err);
  }
});
app.use(morgan(config.nodeEnv === 'production' ? 'combined' : 'dev'));
app.use('/api', apiLimiter);

// Health Check (verifies live SQL Server 2022 connection)
app.get('/api/health', async (req, res) => {
  try {
    const pool = await getPool();
    const result = await pool.request().query('SELECT DB_NAME() AS DatabaseName, @@SERVERNAME AS ServerName, SYSUTCDATETIME() AS UtcTime');
    res.json({
      success: true,
      status: 'UP',
      database: result.recordset[0],
      environment: config.nodeEnv,
    });
  } catch (err) {
    res.status(503).json({
      success: false,
      status: 'DOWN',
      message: 'Database connectivity failed',
      error: err.message,
    });
  }
});

// Swagger / OpenAPI Documentation
app.get('/api-docs.json', (req, res) => res.json(swaggerSpec));
app.use('/api-docs', swaggerUi.serve, swaggerUi.setup(swaggerSpec));

// API Routes
app.use('/api/auth', authRoutes);
app.use('/api/users', userRoutes);
app.use('/api/products', productWeighmentRoutes);
app.use('/api/sales', salesRoutes);
app.use('/api', masterRoutes);
app.use('/api/daily-entries', dailyEntriesRoutes);
app.use('/api', waterRoutes);
app.use('/api', densityRoutes);
app.use('/api', productionRoutes);
app.use('/api', labourRoutes);
app.use('/api', machineryRoutes);
app.use('/api', inventoryRoutes);
app.use('/api', expenseRoutes);
app.use('/api/approvals', approvalRoutes);
app.use('/api', auditNotificationRoutes);
app.use('/api/reports', reportRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/location-plots', locationPlotRoutes);
app.use('/api', auditAlertRoutes);
app.use('/api', fieldRoutes);
app.use('/api', monitoringRoutes);
app.use('/api/pan-targets', panTargetRoutes);
app.use('/api/pan-operations', panOperationsRoutes);
app.use('/api/crystallizer-cycles', crystallizerCycleRoutes);
app.use('/api/salt-harvest', saltHarvestRoutes);
app.use('/api/trade', tradeRoutes);
app.use('/api/md-ai', mdAiRoutes);

// 404 & Centralized Error Handler
app.use(notFoundHandler);
app.use(errorHandler);

const server = app.listen(config.port, async () => {
  console.log(`SBM Saltpan ERP Backend running on http://localhost:${config.port}`);
  console.log(`Swagger API Docs available at http://localhost:${config.port}/api-docs`);
  try {
    await getPool();
    console.log(`Connected to Microsoft SQL Server (${config.db.server} / ${config.db.database})`);
    startBackgroundScheduler();
    startReminderScheduler();
  } catch (err) {
    console.error('[Startup Warning] Could not connect to SQL Server:', err.message);
  }
});

async function shutdown(signal) {
  console.log(`\nReceived ${signal}. Closing HTTP server and SQL Server pool...`);
  stopBackgroundScheduler();
  server.close(async () => {
    await closePool();
    process.exit(0);
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
