# Service Request and Assignment Backend (BE-ASMT-001)

NestJS, TypeScript and PostgreSQL (13+), using `pg` with plain SQL.

## Setup
Requirements: Node.js 20+, Docker (or a local PostgreSQL).

```bash
npm install
cp .env.example .env        # set JWT_SECRET and SEED_PASSWORD
docker compose up -d        # creates the app and test databases
npm run db:setup            # schema and seed users
npm run start:dev           # http://localhost:3000
npm test                    # drops and rebuilds tables in TEST_DATABASE_URL
```
Without Docker, create both databases manually.

## Test accounts
`customer1@test.local`, `customer2@test.local`, `provider1@test.local`, `provider2@test.local`.
Password: your `SEED_PASSWORD`. Providers start as unavailable.

## API
All routes except login need `Authorization: Bearer <token>`.

| Method | Path | Role | Body |
|---|---|---|---|
| POST | /auth/login | any | `{"email","password"}` |
| PATCH | /providers/me/availability | provider | `{"available": true}` |
| POST | /requests | customer | `{"pickup":{"lat","lng"},"destination":{"lat","lng"}}` |
| GET | /requests | both | |
| POST | /requests/:id/accept | provider | |
| POST | /requests/:id/complete | assigned provider | |
| POST | /requests/:id/cancel | owning customer | |

```bash
curl -s -X POST localhost:3000/auth/login -H 'Content-Type: application/json' \
  -d '{"email":"customer1@test.local","password":"<SEED_PASSWORD>"}'
```

Errors share one shape: `{statusCode, message, path, timestamp}`.
Codes: 400 validation, 401 authentication, 403 role or unavailable, 404 missing or not yours, 409 state conflict.

## Preventing duplicate assignments
1. **Conditional update:** `UPDATE ... WHERE id = $1 AND status = 'PENDING'`. A second transaction waits on the row lock, re-checks the condition and matches nothing.
2. **Partial unique index** on `provider_id WHERE status = 'ACCEPTED'`: the database itself refuses a second active request.
3. **Provider row lock** (`SELECT ... FOR UPDATE`): availability cannot change in the middle of an accept.
4. A check constraint keeps `status` and `provider_id` consistent.

A repeated accept by the assigned provider returns 200 with the same record.

## Assumptions and limitations
- A provider may switch to unavailable while holding a request and can still complete it.
- Providers see pending requests (without customer ID) only while available.
- Accepted requests cannot be cancelled.
- `schema.sql` is an initial schema, not a versioned migration system.
- No pagination, rate limiting, refresh tokens or token revocation.

## AI tools disclosure
Claude (Anthropic) was used to generate the initial source code, schema, tests and documentation.
[I ran the setup and the test suite locally (8/8 passing), adjusted the database port, and reviewed the code]
