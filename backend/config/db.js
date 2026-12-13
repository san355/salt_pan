const config = require('./env');

// Select SQL Server driver dynamically based on configured authentication/network mode
const sql = config.db.driver === 'msnodesqlv8'
  ? require('mssql/msnodesqlv8')
  : require('mssql');

let poolPromise = null;

/**
 * Build SQL Server connection configuration for either Windows Auth (ODBC/msnodesqlv8)
 * or SQL Server Authentication (tedious TCP/IP).
 */
function buildPoolConfig() {
  if (config.db.driver === 'msnodesqlv8') {
    const trusted = config.db.authMode === 'windows' ? 'Trusted_Connection=yes;' : `Uid=${config.db.user};Pwd=${config.db.password};`;
    const trustCert = config.db.trustServerCertificate ? 'TrustServerCertificate=yes;' : '';
    const encryptFlag = config.db.encrypt ? 'Encrypt=yes;' : 'Encrypt=no;';
    return {
      connectionString: `Driver={${config.db.odbcDriver}};Server=${config.db.server};Database=${config.db.database};${trusted}${encryptFlag}${trustCert}`,
      pool: { max: 20, min: 2, idleTimeoutMillis: 30000 },
    };
  }

  // Parse named instance vs host\instance for tedious
  const [serverHost, instanceName] = config.db.server.split('\\');
  const poolConfig = {
    server: serverHost,
    database: config.db.database,
    user: config.db.user,
    password: config.db.password,
    connectionTimeout: 60000,
    requestTimeout: 60000,
    options: {
      encrypt: config.db.encrypt,
      trustServerCertificate: config.db.trustServerCertificate,
      enableArithAbort: true,
    },
    pool: { max: 10, min: 0, idleTimeoutMillis: 60000, acquireTimeoutMillis: 60000 },
  };

  if (instanceName) {
    poolConfig.options.instanceName = instanceName;
  } else {
    poolConfig.port = config.db.port;
  }
  return poolConfig;
}

/**
 * Get or initialize the shared SQL Server connection pool.
 */
async function getPool() {
  if (!poolPromise) {
    const poolConfig = buildPoolConfig();
    poolPromise = new sql.ConnectionPool(poolConfig)
      .connect()
      .then((pool) => {
        pool.on('error', (err) => {
          console.error('[SQL Server Pool Error]', err.message);
          poolPromise = null;
        });
        const keepAlive = setInterval(() => {
          pool.request().query('SELECT 1').catch(() => {});
        }, 50000);
        if (keepAlive.unref) keepAlive.unref();
        return pool;
      })
      .catch((err) => {
        poolPromise = null;
        throw err;
      });
  }
  return poolPromise;
}

/**
 * Execute a parameterized query on the shared connection pool.
 * @param {string} queryText
 * @param {Array<{name: string, type: any, value: any}>} params
 */
async function resetPool() {
  const current = poolPromise;
  poolPromise = null;
  if (current) {
    try {
      const pool = await current;
      await pool.close();
    } catch (_) {}
  }
}

async function executeQuery(queryText, params = [], retry = true) {
  try {
    const pool = await getPool();
    const request = pool.request();
    for (const param of params) {
      request.input(param.name, param.type, param.value);
    }
    return await request.query(queryText);
  } catch (err) {
    const msg = String(err?.message || '');
    if (retry && (msg.includes('acquire a connection') || msg.includes('ECONN') || msg.includes('ESOCKET') || msg.includes('closed'))) {
      await resetPool();
      return executeQuery(queryText, params, false);
    }
    throw err;
  }
}

/**
 * Execute a callback inside an explicit SQL Server transaction.
 * Automatically commits on success and rolls back on failure.
 */
async function withTransaction(workFn) {
  const pool = await getPool();
  const transaction = new sql.Transaction(pool);
  await transaction.begin(sql.ISOLATION_LEVEL.READ_COMMITTED);
  try {
    const result = await workFn(transaction, sql);
    await transaction.commit();
    return result;
  } catch (err) {
    try {
      await transaction.rollback();
    } catch (rollbackErr) {
      console.error('[SQL Rollback Error]', rollbackErr.message);
    }
    throw err;
  }
}

async function closePool() {
  if (poolPromise) {
    const pool = await poolPromise;
    await pool.close();
    poolPromise = null;
  }
}

module.exports = {
  sql,
  getPool,
  executeQuery,
  withTransaction,
  closePool,
};
