-- 1. transport.boardings (Estado de dupla confirmação de embarque por trip_passenger)
CREATE TABLE IF NOT EXISTS transport.boardings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE RESTRICT,
  trip_passenger_id uuid NOT NULL,
  state text NOT NULL DEFAULT 'WAITING_PICKUP',
  driver_confirmed_at timestamptz,
  driver_confirmed_by uuid,
  passenger_confirmed_at timestamptz,
  passenger_confirmed_by uuid,
  admin_exception_at timestamptz,
  admin_exception_by uuid,
  admin_exception_reason text,
  validated_at timestamptz,
  version bigint NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_transport_boardings_tenant_id_id UNIQUE (tenant_id, id),
  CONSTRAINT uq_transport_boardings_passenger UNIQUE (tenant_id, trip_passenger_id),
  CONSTRAINT fk_transport_boardings_passenger FOREIGN KEY (tenant_id, trip_passenger_id)
    REFERENCES transport.trip_passengers(tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT chk_transport_boardings_state CHECK (
    state IN (
      'EXPECTED',
      'WAITING_PICKUP',
      'DRIVER_CONFIRMED',
      'PASSENGER_CONFIRMED',
      'OPERATIONALLY_ACCEPTED_PASSENGER_PENDING',
      'VALIDATED',
      'CONTESTED'
    )
  )
);

ALTER TABLE transport.boardings ENABLE ROW LEVEL SECURITY;
ALTER TABLE transport.boardings FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'transport' AND tablename = 'boardings' AND policyname = 'transport_boardings_tenant_isolation'
  ) THEN
    CREATE POLICY transport_boardings_tenant_isolation ON transport.boardings
      USING (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid)
      WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid);
  END IF;
END $$;

-- 2. transport.boarding_events (Log append-only de evidências de embarque)
CREATE TABLE IF NOT EXISTS transport.boarding_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE RESTRICT,
  boarding_id uuid NOT NULL,
  event_type text NOT NULL,
  actor_type text NOT NULL,
  actor_id uuid,
  recorded_at_device timestamptz,
  received_at_server timestamptz NOT NULL DEFAULT now(),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  CONSTRAINT uq_transport_boarding_events_tenant_id_id UNIQUE (tenant_id, id),
  CONSTRAINT fk_transport_boarding_events_boarding FOREIGN KEY (tenant_id, boarding_id)
    REFERENCES transport.boardings(tenant_id, id) ON DELETE CASCADE
);

ALTER TABLE transport.boarding_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE transport.boarding_events FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'transport' AND tablename = 'boarding_events' AND policyname = 'transport_boarding_events_tenant_isolation'
  ) THEN
    CREATE POLICY transport_boarding_events_tenant_isolation ON transport.boarding_events
      USING (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid)
      WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_transport_boarding_events_boarding
  ON transport.boarding_events (tenant_id, boarding_id, received_at_server);

-- 3. transport.boarding_disputes (Contestações formais de embarque sem apagar histórico)
CREATE TABLE IF NOT EXISTS transport.boarding_disputes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE RESTRICT,
  boarding_id uuid NOT NULL,
  opened_by uuid,
  reason text NOT NULL,
  status text NOT NULL DEFAULT 'OPEN',
  opened_at timestamptz NOT NULL DEFAULT now(),
  resolved_by uuid,
  resolved_at timestamptz,
  resolution text,
  CONSTRAINT uq_transport_boarding_disputes_tenant_id_id UNIQUE (tenant_id, id),
  CONSTRAINT fk_transport_boarding_disputes_boarding FOREIGN KEY (tenant_id, boarding_id)
    REFERENCES transport.boardings(tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT chk_transport_boarding_disputes_status CHECK (status IN ('OPEN', 'RESOLVED', 'DISMISSED'))
);

ALTER TABLE transport.boarding_disputes ENABLE ROW LEVEL SECURITY;
ALTER TABLE transport.boarding_disputes FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'transport' AND tablename = 'boarding_disputes' AND policyname = 'transport_boarding_disputes_tenant_isolation'
  ) THEN
    CREATE POLICY transport_boarding_disputes_tenant_isolation ON transport.boarding_disputes
      USING (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid)
      WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid);
  END IF;
END $$;

-- 4. transport.pickup_waits (Controle de espera e no-show com tolerância de 5 min = 300s)
CREATE TABLE IF NOT EXISTS transport.pickup_waits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE RESTRICT,
  trip_passenger_id uuid NOT NULL,
  vehicle_arrived_at timestamptz NOT NULL,
  tolerance_started_at timestamptz NOT NULL,
  tolerance_ends_at timestamptz NOT NULL,
  tolerance_seconds integer NOT NULL DEFAULT 300,
  closed_at timestamptz,
  closed_by uuid,
  result text NOT NULL DEFAULT 'TOLERANCE_RUNNING',
  version bigint NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_transport_pickup_waits_tenant_id_id UNIQUE (tenant_id, id),
  CONSTRAINT uq_transport_pickup_waits_passenger UNIQUE (tenant_id, trip_passenger_id),
  CONSTRAINT fk_transport_pickup_waits_passenger FOREIGN KEY (tenant_id, trip_passenger_id)
    REFERENCES transport.trip_passengers(tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT chk_transport_pickup_waits_result CHECK (
    result IN ('TOLERANCE_RUNNING', 'ELIGIBLE_FOR_NO_SHOW', 'BOARDED', 'NO_SHOW', 'CANCELLED')
  )
);

ALTER TABLE transport.pickup_waits ENABLE ROW LEVEL SECURITY;
ALTER TABLE transport.pickup_waits FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'transport' AND tablename = 'pickup_waits' AND policyname = 'transport_pickup_waits_tenant_isolation'
  ) THEN
    CREATE POLICY transport_pickup_waits_tenant_isolation ON transport.pickup_waits
      USING (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid)
      WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid);
  END IF;
END $$;

-- 5. transport.passenger_cancellations (Cancelamentos com cutoff snapshot de 30 min = 1800s)
CREATE TABLE IF NOT EXISTS transport.passenger_cancellations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE RESTRICT,
  trip_passenger_id uuid NOT NULL,
  requested_by uuid,
  requested_at timestamptz NOT NULL DEFAULT now(),
  reason text NOT NULL,
  cancellation_type text NOT NULL,
  cutoff_snapshot_seconds integer NOT NULL DEFAULT 1800,
  approved_by uuid,
  status text NOT NULL DEFAULT 'APPROVED',
  CONSTRAINT uq_transport_passenger_cancellations_tenant_id_id UNIQUE (tenant_id, id),
  CONSTRAINT fk_transport_passenger_cancellations_passenger FOREIGN KEY (tenant_id, trip_passenger_id)
    REFERENCES transport.trip_passengers(tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT chk_transport_passenger_cancellations_type CHECK (cancellation_type IN ('PASSENGER_REGULAR', 'ADMIN_EXCEPTION')),
  CONSTRAINT chk_transport_passenger_cancellations_status CHECK (status IN ('APPROVED', 'REJECTED'))
);

ALTER TABLE transport.passenger_cancellations ENABLE ROW LEVEL SECURITY;
ALTER TABLE transport.passenger_cancellations FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'transport' AND tablename = 'passenger_cancellations' AND policyname = 'transport_passenger_cancellations_tenant_isolation'
  ) THEN
    CREATE POLICY transport_passenger_cancellations_tenant_isolation ON transport.passenger_cancellations
      USING (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid)
      WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid);
  END IF;
END $$;

-- 6. transport.dropoffs (Dupla confirmação de desembarque)
CREATE TABLE IF NOT EXISTS transport.dropoffs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE RESTRICT,
  trip_passenger_id uuid NOT NULL,
  state text NOT NULL DEFAULT 'WAITING_DROPOFF',
  driver_confirmed_at timestamptz,
  driver_confirmed_by uuid,
  passenger_confirmed_at timestamptz,
  passenger_confirmed_by uuid,
  admin_exception_at timestamptz,
  admin_exception_by uuid,
  admin_exception_reason text,
  validated_at timestamptz,
  version bigint NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_transport_dropoffs_tenant_id_id UNIQUE (tenant_id, id),
  CONSTRAINT uq_transport_dropoffs_passenger UNIQUE (tenant_id, trip_passenger_id),
  CONSTRAINT fk_transport_dropoffs_passenger FOREIGN KEY (tenant_id, trip_passenger_id)
    REFERENCES transport.trip_passengers(tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT chk_transport_dropoffs_state CHECK (
    state IN (
      'WAITING_DROPOFF',
      'DRIVER_CONFIRMED_DROPOFF',
      'PASSENGER_CONFIRMED_DROPOFF',
      'VALIDATED_DROPOFF'
    )
  )
);

ALTER TABLE transport.dropoffs ENABLE ROW LEVEL SECURITY;
ALTER TABLE transport.dropoffs FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'transport' AND tablename = 'dropoffs' AND policyname = 'transport_dropoffs_tenant_isolation'
  ) THEN
    CREATE POLICY transport_dropoffs_tenant_isolation ON transport.dropoffs
      USING (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid)
      WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid);
  END IF;
END $$;

-- 7. transport.dropoff_events (Log append-only de eventos de desembarque)
CREATE TABLE IF NOT EXISTS transport.dropoff_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE RESTRICT,
  dropoff_id uuid NOT NULL,
  event_type text NOT NULL,
  actor_type text NOT NULL,
  actor_id uuid,
  recorded_at_device timestamptz,
  received_at_server timestamptz NOT NULL DEFAULT now(),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  CONSTRAINT uq_transport_dropoff_events_tenant_id_id UNIQUE (tenant_id, id),
  CONSTRAINT fk_transport_dropoff_events_dropoff FOREIGN KEY (tenant_id, dropoff_id)
    REFERENCES transport.dropoffs(tenant_id, id) ON DELETE CASCADE
);

ALTER TABLE transport.dropoff_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE transport.dropoff_events FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'transport' AND tablename = 'dropoff_events' AND policyname = 'transport_dropoff_events_tenant_isolation'
  ) THEN
    CREATE POLICY transport_dropoff_events_tenant_isolation ON transport.dropoff_events
      USING (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid)
      WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid);
  END IF;
END $$;

-- 8. Seed de Permissões RBAC para Boarding & Dropoff
INSERT INTO iam.permissions (code, resource, action, description)
VALUES
  ('boarding:read', 'boarding', 'read', 'Visualizar status de embarque, desembarque, no-show e cancelamentos'),
  ('boarding:driver', 'boarding', 'driver', 'Confirmar embarque, desembarque e registrar espera/no-show como motorista'),
  ('boarding:passenger', 'boarding', 'passenger', 'Confirmar embarque, desembarque, contestar e cancelar viagem como passageiro'),
  ('boarding:admin', 'boarding', 'admin', 'Aplicar exceções administrativas de embarque, desembarque e cancelamento')
ON CONFLICT (code) DO NOTHING;
