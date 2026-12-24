import 'dotenv/config';
import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Pool } from 'pg';
import request from 'supertest';
import { seedUsers, setupDatabase } from '../scripts/seed';
import { AppModule, configureApp } from '../src/app.module';

const url = process.env.TEST_DATABASE_URL;
// The suite drops tables, so refuse anything that is not clearly a test database.
if (!url || !new URL(url).pathname.endsWith('_test')) {
  throw new Error('TEST_DATABASE_URL must point to a database ending in _test');
}
process.env.DATABASE_URL = url;
process.env.JWT_SECRET ??= 'test-only-secret';
const PASSWORD = 'test-only-password';

describe('Service requests (real PostgreSQL)', () => {
  let app: INestApplication;
  let pool: Pool;
  const tokens: Record<string, string> = {};

  const api = () => request(app.getHttpServer());
  const post = (who: string, path: string) =>
    api().post(path).set('Authorization', `Bearer ${tokens[who]}`);
  const body = { pickup: { lat: 30.04, lng: 31.23 }, destination: { lat: 30.06, lng: 31.25 } };
  const createRequest = async (who = 'customer1') =>
    (await post(who, '/requests').send(body).expect(201)).body.id as string;

  const userId = async (who: string) =>
    (await pool.query('SELECT id FROM users WHERE email = $1', [`${who}@test.local`])).rows[0].id as string;

  // Waits until PostgreSQL reports this many sessions blocked on a lock.
  const waitForBlocked = async (count: number) => {
    for (let i = 0; i < 200; i++) {
      const { rows } = await pool.query(
        "SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'",
      );
      if (rows[0].n >= count) return;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    throw new Error(`Expected ${count} blocked session(s)`);
  };

  const setAvailability = (who: string, available: boolean) =>
    api().patch('/providers/me/availability')
      .set('Authorization', `Bearer ${tokens[who]}`).send({ available });

  beforeAll(async () => {
    pool = new Pool({ connectionString: url });
    await pool.query('DROP TABLE IF EXISTS service_requests, users');
    await setupDatabase(pool, PASSWORD);
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = module.createNestApplication();
    configureApp(app);
    await app.listen(0);
    for (const who of ['customer1', 'customer2', 'provider1', 'provider2']) {
      const res = await api().post('/auth/login')
        .send({ email: `${who}@test.local`, password: PASSWORD }).expect(200);
      tokens[who] = res.body.accessToken;
    }
  });

  beforeEach(async () => {
    await pool.query('DELETE FROM service_requests');
    await pool.query("UPDATE users SET is_available = (role = 'PROVIDER')");
  });

  afterAll(async () => {
    await app?.close();
    await pool?.end();
  });

  it('creates, accepts and completes a request', async () => {
    const id = await createRequest();
    const accepted = await post('provider1', `/requests/${id}/accept`).expect(200);
    expect(accepted.body.status).toBe('ACCEPTED');
    const done = await post('provider1', `/requests/${id}/complete`).expect(200);
    expect(done.body.status).toBe('COMPLETED');
  });

  it('lets only one of two simultaneous providers win', async () => {
    for (let round = 0; round < 10; round++) {
      await pool.query('DELETE FROM service_requests');
      const id = await createRequest();
      const results = await Promise.all([
        post('provider1', `/requests/${id}/accept`),
        post('provider2', `/requests/${id}/accept`),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    }
  });

  it('prevents multiple active requests for one provider', async () => {
    const [a, b] = [await createRequest(), await createRequest()];
    const results = await Promise.all([
      post('provider1', `/requests/${a}/accept`),
      post('provider1', `/requests/${b}/accept`),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    const { rows } = await pool.query("SELECT count(*)::int AS n FROM service_requests WHERE status = 'ACCEPTED'");
    expect(rows[0].n).toBe(1);
  });

  it('treats a repeated accept as the same assignment', async () => {
    const id = await createRequest();
    const first = await post('provider1', `/requests/${id}/accept`).expect(200);
    const second = await post('provider1', `/requests/${id}/accept`).expect(200);
    expect(second.body).toEqual(first.body);
  });

  it('rejects unavailable providers', async () => {
    await api().patch('/providers/me/availability')
      .set('Authorization', `Bearer ${tokens.provider1}`).send({ available: false }).expect(200);
    const id = await createRequest();
    await post('provider1', `/requests/${id}/accept`).expect(403);
  });

  it('blocks unauthorized access', async () => {
    const id = await createRequest();
    await api().get('/requests').expect(401);
    await post('provider1', '/requests').send(body).expect(403);
    await post('customer2', `/requests/${id}/cancel`).expect(404);
    const other = await api().get('/requests')
      .set('Authorization', `Bearer ${tokens.customer2}`).expect(200);
    expect(other.body).toEqual([]);
    await post('provider1', `/requests/${id}/accept`).expect(200);
    await post('provider2', `/requests/${id}/complete`).expect(404);
  });

  it('rejects invalid status transitions', async () => {
    const id = await createRequest();
    await post('provider1', `/requests/${id}/complete`).expect(409);
    await post('customer1', `/requests/${id}/cancel`).expect(200);
    await post('provider1', `/requests/${id}/accept`).expect(409);
    await post('customer1', `/requests/${id}/cancel`).expect(409);
  });

  it('validates input', async () => {
    await post('customer1', '/requests')
      .send({ ...body, pickup: { lat: 200, lng: 0 } }).expect(400);
    await post('customer1', '/requests').send({ ...body, status: 'COMPLETED' }).expect(400);
    await post('provider1', '/requests/not-a-uuid/accept').expect(400);
  });

  describe('concurrent availability changes', () => {
    it('rejects an accept that waits behind a change to unavailable', async () => {
      const id = await createRequest();
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query('UPDATE users SET is_available = false WHERE id = $1', [await userId('provider1')]);
        const accept = post('provider1', `/requests/${id}/accept`).then((r) => r);
        await waitForBlocked(1);
        await client.query('COMMIT');
        expect((await accept).status).toBe(403);
      } finally {
        await client.query('ROLLBACK');
        client.release();
      }
    });

    it('makes an availability change wait for an accept in progress', async () => {
      const id = await createRequest();
      const client = await pool.connect();
      try {
        // Holding the request row stops the accept after it has locked the provider.
        await client.query('BEGIN');
        await client.query('SELECT 1 FROM service_requests WHERE id = $1 FOR UPDATE', [id]);
        const accept = post('provider1', `/requests/${id}/accept`).then((r) => r);
        await waitForBlocked(1);
        const toggle = setAvailability('provider1', false).then((r) => r);
        await waitForBlocked(2);
        await client.query('COMMIT');
        expect((await accept).status).toBe(200);
        expect((await toggle).status).toBe(200);
      } finally {
        await client.query('ROLLBACK');
        client.release();
      }
    });
  });

  describe('database constraints, without the application', () => {
    const insert = (customerId: string, providerId: string | null = null, status = 'PENDING') =>
      pool.query(
        `INSERT INTO service_requests
           (customer_id, provider_id, status, pickup_lat, pickup_lng, destination_lat, destination_lng)
         VALUES ($1,$2,$3,30,31,30,31) RETURNING id`,
        [customerId, providerId, status],
      );

    it('refuses a second active request for a provider', async () => {
      const [c, p] = [await userId('customer1'), await userId('provider1')];
      await insert(c, p, 'ACCEPTED');
      await expect(insert(c, p, 'ACCEPTED')).rejects.toMatchObject({
        code: '23505', constraint: 'one_active_request_per_provider',
      });
    });

    it('refuses it between two concurrent transactions', async () => {
      const [c, p] = [await userId('customer1'), await userId('provider1')];
      const first = (await insert(c)).rows[0].id;
      const second = (await insert(c)).rows[0].id;
      const assign = "UPDATE service_requests SET status = 'ACCEPTED', provider_id = $1 WHERE id = $2";
      const a = await pool.connect();
      const b = await pool.connect();
      try {
        await a.query('BEGIN');
        await b.query('BEGIN');
        await a.query(assign, [p, first]);
        const blocked = b.query(assign, [p, second]).then(() => null, (e) => e);
        await waitForBlocked(1);
        await a.query('COMMIT');
        expect(await blocked).toMatchObject({ code: '23505' });
      } finally {
        await a.query('ROLLBACK');
        await b.query('ROLLBACK');
        a.release();
        b.release();
      }
    });

    it('enforces user roles', async () => {
      const [c, c2, p] = [await userId('customer1'), await userId('customer2'), await userId('provider1')];
      await expect(insert(p)).rejects.toMatchObject({ constraint: 'request_customer_has_role' });
      await expect(insert(c, c2, 'ACCEPTED')).rejects.toMatchObject({ constraint: 'request_provider_has_role' });
      await expect(pool.query('UPDATE users SET is_available = true WHERE id = $1', [c]))
        .rejects.toMatchObject({ constraint: 'only_providers_available' });
    });

    it('requires provider and status to match', async () => {
      await expect(insert(await userId('customer1'), null, 'ACCEPTED'))
        .rejects.toMatchObject({ constraint: 'provider_matches_status' });
    });
  });

  it('refuses to seed outside development and test', async () => {
    const original = process.env.NODE_ENV;
    try {
      for (const env of ['production', 'staging', '']) {
        process.env.NODE_ENV = env;
        await expect(seedUsers(pool, PASSWORD)).rejects.toThrow('Seeding is allowed only');
      }
    } finally {
      process.env.NODE_ENV = original;
    }
  });
});
