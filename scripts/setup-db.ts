import 'dotenv/config';
import { Pool } from 'pg';
import { setupDatabase } from './seed';

async function main() {
  const { DATABASE_URL, SEED_PASSWORD } = process.env;
  if (!DATABASE_URL || !SEED_PASSWORD) throw new Error('DATABASE_URL and SEED_PASSWORD are required');
  const pool = new Pool({ connectionString: DATABASE_URL });
  try {
    await setupDatabase(pool, SEED_PASSWORD);
    console.log('Database ready');
  } finally {
    await pool.end();
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
