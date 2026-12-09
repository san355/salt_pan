const swaggerJsdoc = require('swagger-jsdoc');

const swaggerDefinition = {
  openapi: '3.0.3',
  info: {
    title: 'SBM Saltpan ERP API',
    version: '1.0.0',
    description: 'REST API documentation for SBM Group Saltpan Business Management System (Microsoft SQL Server 2022 + Express.js).',
  },
  servers: [
    { url: 'http://localhost:5000', description: 'Local Development Server' },
  ],
  components: {
    securitySchemes: {
      bearerAuth: {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
      },
    },
  },
  security: [{ bearerAuth: [] }],
  paths: {
    '/api/health': { get: { tags: ['System'], summary: 'Check API and SQL Server 2022 connectivity', security: [] } },
    '/api/auth/login': { post: { tags: ['Auth'], summary: 'Authenticate user and return JWT access + refresh tokens', security: [] } },
    '/api/auth/refresh': { post: { tags: ['Auth'], summary: 'Rotate refresh token and issue new access token', security: [] } },
    '/api/auth/logout': { post: { tags: ['Auth'], summary: 'Revoke refresh token and log out' } },
    '/api/auth/me': { get: { tags: ['Auth'], summary: 'Get authenticated user profile and assigned saltpans' } },
    '/api/saltpans': { get: { tags: ['Master Data'], summary: 'List saltpans (scoped by role)' }, post: { tags: ['Master Data'], summary: 'Create saltpan' } },
    '/api/reservoirs': { get: { tags: ['Master Data'], summary: 'List reservoirs' }, post: { tags: ['Master Data'], summary: 'Create reservoir' } },
    '/api/crystallizers': { get: { tags: ['Master Data'], summary: 'List crystallizers' }, post: { tags: ['Master Data'], summary: 'Create crystallizer' } },
    '/api/employees': { get: { tags: ['Master Data'], summary: 'List employees' }, post: { tags: ['Master Data'], summary: 'Create employee' } },
    '/api/equipment': { get: { tags: ['Master Data'], summary: 'List machinery & equipment' }, post: { tags: ['Master Data'], summary: 'Create equipment' } },
    '/api/products': { get: { tags: ['Master Data'], summary: 'List products (Salt, Gypsum, Bittern)' }, post: { tags: ['Master Data'], summary: 'Create product' } },
    '/api/daily-entries': { get: { tags: ['Operations'], summary: 'List daily saltpan reports' }, post: { tags: ['Operations'], summary: 'Create/submit daily saltpan report' } },
    '/api/water-entries': { get: { tags: ['Water'], summary: 'List water intake/balance entries' }, post: { tags: ['Water'], summary: 'Record water intake or level' } },
    '/api/water-transfers': { get: { tags: ['Water'], summary: 'List water transfers' }, post: { tags: ['Water'], summary: 'Atomic reservoir/pan water transfer' } },
    '/api/water-balances': { get: { tags: ['Water'], summary: 'Get calculated reservoir & pan water balances' } },
    '/api/density-readings': { get: { tags: ['Density'], summary: 'List pan-wise brine density readings' }, post: { tags: ['Density'], summary: 'Record brine density reading' } },
    '/api/gypsum-entries': { get: { tags: ['Production'], summary: 'List gypsum formation/collection' }, post: { tags: ['Production'], summary: 'Record gypsum entry' } },
    '/api/salt-production': { get: { tags: ['Production'], summary: 'List salt production entries' }, post: { tags: ['Production'], summary: 'Record salt production' } },
    '/api/attendance': { get: { tags: ['Labour'], summary: 'List labour attendance' }, post: { tags: ['Labour'], summary: 'Mark daily attendance' } },
    '/api/maintenance-logs': { get: { tags: ['Machinery'], summary: 'List maintenance logs' }, post: { tags: ['Machinery'], summary: 'Create maintenance request' } },
    '/api/stock': { get: { tags: ['Inventory'], summary: 'Get central or pan-wise stock balances' } },
    '/api/dispatch': { get: { tags: ['Dispatch'], summary: 'List dispatches' }, post: { tags: ['Dispatch'], summary: 'Record dispatch and deduct stock' } },
    '/api/expenses': { get: { tags: ['Finance'], summary: 'List operating expenses' }, post: { tags: ['Finance'], summary: 'Record operating expense' } },
    '/api/approvals/pending': { get: { tags: ['Workflow'], summary: 'List pending approvals & correction requests' } },
    '/api/approvals/{id}/approve': { post: { tags: ['Workflow'], summary: 'Approve submission and lock record' } },
    '/api/approvals/{id}/reject': { post: { tags: ['Workflow'], summary: 'Reject submission with reason' } },
    '/api/reports/{reportType}': { get: { tags: ['Reports'], summary: 'Generate JSON/Excel/PDF report for any of the 13 report types' } },
    '/api/dashboard/supervisor': { get: { tags: ['Dashboards'], summary: 'Supervisor operational dashboard' } },
    '/api/dashboard/manager': { get: { tags: ['Dashboards'], summary: 'Manager verification & performance dashboard' } },
    '/api/dashboard/md': { get: { tags: ['Dashboards'], summary: 'MD consolidated management dashboard' } },
  },
};

const swaggerSpec = swaggerJsdoc({
  swaggerDefinition,
  apis: [],
});

module.exports = swaggerSpec;
