import fs from 'fs';
import path from 'path';
import { getPool } from './db.js';

async function initDb() {
  const schemaPath = path.resolve(process.cwd(), 'db/schema.sql');
  const sql = fs.readFileSync(schemaPath, 'utf8');
  const pool = getPool();
  try {
    await pool.query(sql);
    console.log(`Database schema applied from ${schemaPath}`);
  } finally {
    await pool.end();
  }
}

initDb().catch((error) => {
  console.error('Failed to apply database schema:', error);
  process.exit(1);
});
