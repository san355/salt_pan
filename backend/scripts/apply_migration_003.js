const fs = require('fs');
const path = require('path');
const { getPool, sql } = require('../config/db');

async function main() {
  const pool = await getPool();
  const migPath = path.join(__dirname, '../../database/migrations/003_fix_locationplots_dailyplotentries_cycles.sql');
  const migSql = fs.readFileSync(migPath, 'utf8');
  const batches = migSql.split(/^\s*GO\s*$/gim).map((b) => b.trim()).filter(Boolean);

  for (const batch of batches) {
    await pool.request().query(batch);
  }
  console.log('Migration 003 applied.');

  // Link each LocationPlot to its matching real SaltpanId in dbo.Saltpans
  const plotsRes = await pool.request().query('SELECT PlotId, LocationCode, PlotName FROM dbo.LocationPlots');
  for (const plot of plotsRes.recordset) {
    const cleanPlot = plot.PlotName.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').toUpperCase();
    const panNumber = `${plot.LocationCode}-${cleanPlot}`.slice(0, 30);
    await pool.request()
      .input('PlotId', sql.Int, plot.PlotId)
      .input('PanNumber', sql.NVarChar(30), panNumber)
      .query(`
        UPDATE dbo.LocationPlots
        SET SaltpanId = (SELECT TOP 1 SaltpanId FROM dbo.Saltpans WHERE PanNumber = @PanNumber)
        WHERE PlotId = @PlotId;
      `);
  }
  console.log('Linked LocationPlots.SaltpanId to real Saltpans.');
  process.exit(0);
}

main().catch((e) => { console.error(e); process.exit(1); });
