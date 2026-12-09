/**
 * One-time script: reset seeded user passwords to match seed.sql comments.
 * Run: node scripts/resetPasswords.js
 */
const bcrypt = require('bcryptjs');
const { executeQuery, closePool, sql } = require('../config/db');

const users = [
  { username: 'md_admin',  password: 'SbmMd@2026'  },
  { username: 'mgr_ops',   password: 'SbmMgr@2026' },
  { username: 'sup_north', password: 'SbmSup@2026' },
  { username: 'sup_south', password: 'SbmSup@2026' },
];

async function main() {
  for (const u of users) {
    const hash = await bcrypt.hash(u.password, 10);
    await executeQuery(
      `UPDATE dbo.Users SET PasswordHash = @Hash, UpdatedAt = SYSUTCDATETIME() WHERE Username = @Username`,
      [
        { name: 'Hash',     type: sql.NVarChar(255), value: hash },
        { name: 'Username', type: sql.NVarChar(60),  value: u.username },
      ]
    );
    const ok = await bcrypt.compare(u.password, hash);
    console.log(`${u.username}: updated, verify=${ok}`);
  }

  console.log('\nAll passwords reset to seed defaults.');
  await closePool();
  process.exit(0);
}

main().catch(err => { console.error(err.message); process.exit(1); });
