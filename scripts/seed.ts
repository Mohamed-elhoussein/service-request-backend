import { readFileSync } from 'fs';
import { join } from 'path';
import { hash } from 'bcryptjs';
import { Pool } from 'pg';

const SEED_ENVIRONMENTS = ['development', 'test'];

export const canSeed = () => SEED_ENVIRONMENTS.includes(process.env.NODE_ENV ?? '');

export async function applySchema(pool: Pool) {
  await pool.query(readFileSync(join(__dirname, '../db/schema.sql'), 'utf8'));
}

export async function seedUsers(pool: Pool, password: string) {
  // Allow-list: an unset NODE_ENV is refused too.
  if (!canSeed()) throw new Error('Seeding is allowed only when NODE_ENV is development or test');
  const passwordHash = await hash(password, 10);
  const users = [
    ['customer1@test.local', 'CUSTOMER'],
    ['customer2@test.local', 'CUSTOMER'],
    ['provider1@test.local', 'PROVIDER'],
    ['provider2@test.local', 'PROVIDER'],
  ];
  for (const [email, role] of users) {
    await pool.query(
      `INSERT INTO users (email, password_hash, role) VALUES ($1,$2,$3)
       ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash`,
      [email, passwordHash, role],
    );
  }
}

export async function setupDatabase(pool: Pool, password: string) {
  await applySchema(pool);
  await seedUsers(pool, password);
}
