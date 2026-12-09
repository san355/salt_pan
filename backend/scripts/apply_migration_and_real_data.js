const fs = require('fs');
const path = require('path');
const { getPool, sql } = require('../config/db');

async function main() {
  const pool = await getPool();

  // 1. Apply 002_pan_operations_targets_cycles.sql batch by batch (split on GO)
  const migPath = path.join(__dirname, '../../database/migrations/002_pan_operations_targets_cycles.sql');
  const migSql = fs.readFileSync(migPath, 'utf8');
  const batches = migSql.split(/^\s*GO\s*$/gim).map((b) => b.trim()).filter(Boolean);

  console.log(`Executing ${batches.length} SQL migration batches...`);
  for (const batch of batches) {
    await pool.request().query(batch);
  }
  console.log('Migration 002 applied successfully.');

  // 2. Deactivate dummy example Saltpans (PAN-01..PAN-15) so they don't show up as active
  await pool.request().query(`
    UPDATE dbo.Saltpans
    SET IsActive = 0, Status = 'INACTIVE'
    WHERE PanNumber LIKE 'PAN-%';
  `);
  console.log('Deactivated dummy example PAN-01..PAN-15 records.');

  // 3. Seed real SBM Saltpans from dbo.LocationPlots into dbo.Saltpans (if not already present)
  const plotsRes = await pool.request().query(`
    SELECT PlotId, LocationCode, PlotName, PatthyCount, TheppamCount, TheppamHasStar
    FROM dbo.LocationPlots
    ORDER BY LocationCode, PlotOrder, PlotId;
  `);

  let inserted = 0;
  for (const plot of plotsRes.recordset) {
    const cleanPlot = plot.PlotName.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').toUpperCase();
    const panNumber = `${plot.LocationCode}-${cleanPlot}`.slice(0, 30);
    const panName = `${plot.LocationCode} - ${plot.PlotName}`;
    const remarks = `Patthy: ${plot.PatthyCount ?? 0}, Theppam: ${plot.TheppamCount ?? 0}${plot.TheppamHasStar ? '*' : ''}`;
    const areaAcres = Math.max(1, (plot.PatthyCount || 10) * 0.5);
    const areaHectares = Number((areaAcres * 0.404686).toFixed(4));
    const capacityKL = areaAcres * 1000;

    const exists = await pool.request()
      .input('PanNumber', sql.NVarChar(30), panNumber)
      .query('SELECT SaltpanId FROM dbo.Saltpans WHERE PanNumber = @PanNumber');

    if (exists.recordset.length === 0) {
      await pool.request()
        .input('PanNumber', sql.NVarChar(30), panNumber)
        .input('PanName', sql.NVarChar(120), panName)
        .input('AreaAcres', sql.Decimal(12, 4), areaAcres)
        .input('AreaHectares', sql.Decimal(12, 4), areaHectares)
        .input('CapacityKL', sql.Decimal(14, 2), capacityKL)
        .input('Location', sql.NVarChar(150), plot.LocationCode)
        .input('Remarks', sql.NVarChar(500), remarks)
        .query(`
          INSERT INTO dbo.Saltpans (
            PanNumber, PanName, AreaAcres, AreaHectares, PanType, CapacityKL,
            CurrentWaterLevelCm, CurrentWaterVolKL, Location, Status, OpeningDate, Remarks, IsActive
          )
          VALUES (
            @PanNumber, @PanName, @AreaAcres, @AreaHectares, 'COMBINED', @CapacityKL,
            0, 0, @Location, 'ACTIVE', '2020-01-01', @Remarks, 1
          );
        `);
      inserted++;
    }
  }

  console.log(`Seeded ${inserted} real SBM Saltpan plot units into dbo.Saltpans.`);
  process.exit(0);
}

main().catch((err) => {
  console.error('Migration/Seed Error:', err);
  process.exit(1);
});
