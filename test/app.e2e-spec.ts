import 'dotenv/config';
import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Pool } from 'pg';
import request from 'supertest';
import { setupDatabase } from '../scripts/seed';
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
});
