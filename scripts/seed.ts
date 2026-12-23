import { readFileSync } from 'fs';
import { join } from 'path';
import { hash } from 'bcryptjs';
import { Pool } from 'pg';

export async function setupDatabase(pool: Pool, password: string) {
  await pool.query(readFileSync(join(__dirname, '../db/schema.sql'), 'utf8'));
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
