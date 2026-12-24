CREATE TABLE IF NOT EXISTS users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  role          text NOT NULL CHECK (role IN ('CUSTOMER','PROVIDER')),
  is_available  boolean NOT NULL DEFAULT false
);

CREATE TABLE IF NOT EXISTS service_requests (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id     uuid NOT NULL REFERENCES users(id),
  provider_id     uuid REFERENCES users(id),
  pickup_lat      double precision NOT NULL CHECK (pickup_lat BETWEEN -90 AND 90),
  pickup_lng      double precision NOT NULL CHECK (pickup_lng BETWEEN -180 AND 180),
  destination_lat double precision NOT NULL CHECK (destination_lat BETWEEN -90 AND 90),
  destination_lng double precision NOT NULL CHECK (destination_lng BETWEEN -180 AND 180),
  status          text NOT NULL DEFAULT 'PENDING'
                  CHECK (status IN ('PENDING','ACCEPTED','COMPLETED','CANCELLED')),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT provider_matches_status CHECK (
    (status IN ('PENDING','CANCELLED') AND provider_id IS NULL) OR
    (status IN ('ACCEPTED','COMPLETED') AND provider_id IS NOT NULL)
  )
);

-- A provider can hold at most one active request.
CREATE UNIQUE INDEX IF NOT EXISTS one_active_request_per_provider
  ON service_requests (provider_id) WHERE status = 'ACCEPTED';
CREATE INDEX IF NOT EXISTS requests_customer_idx ON service_requests (customer_id);
CREATE INDEX IF NOT EXISTS requests_pending_idx ON service_requests (created_at) WHERE status = 'PENDING';

-- Role enforcement. Safe to run again, and upgrades a database created by the first version.
-- Composite foreign keys make the database check the role of the referenced user.
ALTER TABLE service_requests
  ADD COLUMN IF NOT EXISTS customer_role text NOT NULL DEFAULT 'CUSTOMER',
  ADD COLUMN IF NOT EXISTS provider_role text NOT NULL DEFAULT 'PROVIDER';

ALTER TABLE service_requests
  DROP CONSTRAINT IF EXISTS request_customer_has_role,
  DROP CONSTRAINT IF EXISTS request_provider_has_role,
  DROP CONSTRAINT IF EXISTS request_customer_role_fixed,
  DROP CONSTRAINT IF EXISTS request_provider_role_fixed;

ALTER TABLE users
  DROP CONSTRAINT IF EXISTS users_id_role_unique,
  DROP CONSTRAINT IF EXISTS only_providers_available;

ALTER TABLE users
  ADD CONSTRAINT users_id_role_unique UNIQUE (id, role),
  ADD CONSTRAINT only_providers_available CHECK (role = 'PROVIDER' OR NOT is_available);

ALTER TABLE service_requests
  ADD CONSTRAINT request_customer_role_fixed CHECK (customer_role = 'CUSTOMER'),
  ADD CONSTRAINT request_provider_role_fixed CHECK (provider_role = 'PROVIDER'),
  ADD CONSTRAINT request_customer_has_role
    FOREIGN KEY (customer_id, customer_role) REFERENCES users (id, role),
  -- Not checked while provider_id is NULL.
  ADD CONSTRAINT request_provider_has_role
    FOREIGN KEY (provider_id, provider_role) REFERENCES users (id, role);
