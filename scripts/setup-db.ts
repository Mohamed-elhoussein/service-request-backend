import 'dotenv/config';
import { Pool } from 'pg';
import { applySchema, canSeed, seedUsers } from './seed';

async function main() {
  const { DATABASE_URL, SEED_PASSWORD } = process.env;
  if (!DATABASE_URL) throw new Error('DATABASE_URL is required');
  if (canSeed() && !SEED_PASSWORD) throw new Error('SEED_PASSWORD is required');
  const pool = new Pool({ connectionString: DATABASE_URL });
  try {
    await applySchema(pool);
    if (canSeed()) {
      await seedUsers(pool, SEED_PASSWORD!);
      console.log('Database ready (schema and test users)');
    } else {
      console.log('Schema applied. Seeding skipped: NODE_ENV is not development or test');
    }
  } finally {
    await pool.end();
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
