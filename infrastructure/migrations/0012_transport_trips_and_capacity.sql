-- 1. transport.trips (Núcleo operacional da viagem)
CREATE TABLE IF NOT EXISTS transport.trips (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE RESTRICT,
  client_company_id uuid,
  source_request_id uuid,
  status text NOT NULL DEFAULT 'DRAFT',
  planned_start_at timestamptz NOT NULL,
  planned_end_at timestamptz NOT NULL,
  actual_start_at timestamptz,
  actual_end_at timestamptz,
  termination_reason text,
  cancellation_reason text,
  current_vehicle_assignment_id uuid,
  current_driver_assignment_id uuid,
  version bigint NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_transport_trips_tenant_id_id UNIQUE (tenant_id, id),
  CONSTRAINT fk_transport_trips_company FOREIGN KEY (tenant_id, client_company_id)
    REFERENCES crm.client_companies(tenant_id, id) ON DELETE SET NULL,
  CONSTRAINT fk_transport_trips_source_request FOREIGN KEY (tenant_id, source_request_id)
    REFERENCES transport.transport_requests(tenant_id, id) ON DELETE SET NULL,
  CONSTRAINT chk_transport_trips_status CHECK (status IN ('DRAFT', 'PLANNED', 'CONFIRMED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED', 'TERMINATED')),
  CONSTRAINT chk_transport_trips_planned_dates CHECK (planned_end_at > planned_start_at)
);

ALTER TABLE transport.trips ENABLE ROW LEVEL SECURITY;
ALTER TABLE transport.trips FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'transport' AND tablename = 'trips' AND policyname = 'transport_trips_tenant_isolation'
  ) THEN
    CREATE POLICY transport_trips_tenant_isolation ON transport.trips
      USING (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid)
      WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_transport_trips_status_start
  ON transport.trips (tenant_id, status, planned_start_at);

CREATE INDEX IF NOT EXISTS idx_transport_trips_start
  ON transport.trips (tenant_id, planned_start_at);

CREATE INDEX IF NOT EXISTS idx_transport_trips_company_start
  ON transport.trips (tenant_id, client_company_id, planned_start_at);

-- 2. transport.trip_stops (Paradas ordenadas com snapshot geográfico imutável)
CREATE TABLE IF NOT EXISTS transport.trip_stops (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE RESTRICT,
  trip_id uuid NOT NULL,
  sequence_no integer NOT NULL,
  stop_type text NOT NULL,
  location_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  point geography(Point, 4326) NOT NULL,
  planned_arrival_at timestamptz,
  actual_arrival_at timestamptz,
  status text NOT NULL DEFAULT 'PENDING',
  version bigint NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_transport_trip_stops_tenant_id_id UNIQUE (tenant_id, id),
  CONSTRAINT uq_transport_trip_stops_tenant_trip_id UNIQUE (tenant_id, trip_id, id),
  CONSTRAINT uq_transport_trip_stops_sequence UNIQUE (tenant_id, trip_id, sequence_no),
  CONSTRAINT fk_transport_trip_stops_trip FOREIGN KEY (tenant_id, trip_id)
    REFERENCES transport.trips(tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT chk_transport_trip_stops_seq CHECK (sequence_no >= 1),
  CONSTRAINT chk_transport_trip_stops_type CHECK (stop_type IN ('PICKUP', 'DROPOFF', 'MIXED', 'WAYPOINT')),
  CONSTRAINT chk_transport_trip_stops_status CHECK (status IN ('PENDING', 'APPROACHING', 'ARRIVED', 'COMPLETED', 'SKIPPED'))
);

ALTER TABLE transport.trip_stops ENABLE ROW LEVEL SECURITY;
ALTER TABLE transport.trip_stops FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'transport' AND tablename = 'trip_stops' AND policyname = 'transport_trip_stops_tenant_isolation'
  ) THEN
    CREATE POLICY transport_trip_stops_tenant_isolation ON transport.trip_stops
      USING (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid)
      WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_transport_trip_stops_point
  ON transport.trip_stops USING GIST (point);

CREATE INDEX IF NOT EXISTS idx_transport_trip_stops_trip_seq
  ON transport.trip_stops (tenant_id, trip_id, sequence_no);

-- 3. transport.trip_passengers (Passageiros por trecho de embarque e desembarque)
CREATE TABLE IF NOT EXISTS transport.trip_passengers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE RESTRICT,
  trip_id uuid NOT NULL,
  employee_id uuid NOT NULL,
  pickup_stop_id uuid NOT NULL,
  dropoff_stop_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'EXPECTED',
  seat_units integer NOT NULL DEFAULT 1,
  version bigint NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_transport_trip_passengers_tenant_id_id UNIQUE (tenant_id, id),
  CONSTRAINT uq_transport_trip_passengers_trip_emp UNIQUE (tenant_id, trip_id, employee_id),
  CONSTRAINT fk_transport_trip_passengers_trip FOREIGN KEY (tenant_id, trip_id)
    REFERENCES transport.trips(tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT fk_transport_trip_passengers_employee FOREIGN KEY (tenant_id, employee_id)
    REFERENCES workforce.employees(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_transport_trip_passengers_pickup_stop FOREIGN KEY (tenant_id, trip_id, pickup_stop_id)
    REFERENCES transport.trip_stops(tenant_id, trip_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_transport_trip_passengers_dropoff_stop FOREIGN KEY (tenant_id, trip_id, dropoff_stop_id)
    REFERENCES transport.trip_stops(tenant_id, trip_id, id) ON DELETE RESTRICT,
  CONSTRAINT chk_transport_trip_passengers_status CHECK (status IN ('EXPECTED', 'WAITING_PICKUP', 'ONBOARD', 'WAITING_DROPOFF', 'DROPPED_OFF', 'CANCELLED', 'NO_SHOW')),
  CONSTRAINT chk_transport_trip_passengers_seats CHECK (seat_units >= 1),
  CONSTRAINT chk_transport_trip_passengers_diff_stops CHECK (pickup_stop_id <> dropoff_stop_id)
);

ALTER TABLE transport.trip_passengers ENABLE ROW LEVEL SECURITY;
ALTER TABLE transport.trip_passengers FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'transport' AND tablename = 'trip_passengers' AND policyname = 'transport_trip_passengers_tenant_isolation'
  ) THEN
    CREATE POLICY transport_trip_passengers_tenant_isolation ON transport.trip_passengers
      USING (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid)
      WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_transport_trip_passengers_trip_status
  ON transport.trip_passengers (tenant_id, trip_id, status);

CREATE INDEX IF NOT EXISTS idx_transport_trip_passengers_emp_status
  ON transport.trip_passengers (tenant_id, employee_id, status);

-- 4. transport.driver_assignments (Histórico temporal append-only de motoristas)
CREATE TABLE IF NOT EXISTS transport.driver_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE RESTRICT,
  trip_id uuid NOT NULL,
  driver_id uuid NOT NULL,
  effective_from timestamptz NOT NULL DEFAULT now(),
  effective_to timestamptz,
  status text NOT NULL DEFAULT 'ACTIVE',
  eligibility_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  assigned_by uuid,
  reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_transport_driver_assignments_tenant_id_id UNIQUE (tenant_id, id),
  CONSTRAINT fk_transport_driver_assignments_trip FOREIGN KEY (tenant_id, trip_id)
    REFERENCES transport.trips(tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT fk_transport_driver_assignments_driver FOREIGN KEY (tenant_id, driver_id)
    REFERENCES workforce.drivers(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT chk_transport_driver_assignments_status CHECK (status IN ('ACTIVE', 'REPLACED', 'CANCELLED'))
);

ALTER TABLE transport.driver_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE transport.driver_assignments FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'transport' AND tablename = 'driver_assignments' AND policyname = 'transport_driver_assignments_tenant_isolation'
  ) THEN
    CREATE POLICY transport_driver_assignments_tenant_isolation ON transport.driver_assignments
      USING (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid)
      WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_transport_driver_assignments_trip
  ON transport.driver_assignments (tenant_id, trip_id, status);

CREATE INDEX IF NOT EXISTS idx_transport_driver_assignments_driver
  ON transport.driver_assignments (tenant_id, driver_id, status);

-- 5. transport.vehicle_assignments (Histórico temporal append-only de veículos)
CREATE TABLE IF NOT EXISTS transport.vehicle_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE RESTRICT,
  trip_id uuid NOT NULL,
  vehicle_id uuid NOT NULL,
  effective_from timestamptz NOT NULL DEFAULT now(),
  effective_to timestamptz,
  status text NOT NULL DEFAULT 'ACTIVE',
  capacity_snapshot integer NOT NULL,
  assigned_by uuid,
  reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_transport_vehicle_assignments_tenant_id_id UNIQUE (tenant_id, id),
  CONSTRAINT fk_transport_vehicle_assignments_trip FOREIGN KEY (tenant_id, trip_id)
    REFERENCES transport.trips(tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT fk_transport_vehicle_assignments_vehicle FOREIGN KEY (tenant_id, vehicle_id)
    REFERENCES fleet.vehicles(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT chk_transport_vehicle_assignments_status CHECK (status IN ('ACTIVE', 'REPLACED', 'CANCELLED')),
  CONSTRAINT chk_transport_vehicle_assignments_capacity CHECK (capacity_snapshot > 0)
);

ALTER TABLE transport.vehicle_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE transport.vehicle_assignments FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'transport' AND tablename = 'vehicle_assignments' AND policyname = 'transport_vehicle_assignments_tenant_isolation'
  ) THEN
    CREATE POLICY transport_vehicle_assignments_tenant_isolation ON transport.vehicle_assignments
      USING (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid)
      WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_transport_vehicle_assignments_trip
  ON transport.vehicle_assignments (tenant_id, trip_id, status);

CREATE INDEX IF NOT EXISTS idx_transport_vehicle_assignments_vehicle
  ON transport.vehicle_assignments (tenant_id, vehicle_id, status);

-- 6. transport.trip_segment_capacity (Projeção de ocupação e capacidade por trecho consecutivo)
CREATE TABLE IF NOT EXISTS transport.trip_segment_capacity (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE RESTRICT,
  trip_id uuid NOT NULL,
  from_stop_id uuid NOT NULL,
  to_stop_id uuid NOT NULL,
  segment_index integer NOT NULL,
  physical_capacity integer NOT NULL,
  planned_occupancy integer NOT NULL DEFAULT 0,
  confirmed_occupancy integer NOT NULL DEFAULT 0,
  projection_version bigint NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_transport_trip_seg_cap_stops UNIQUE (tenant_id, trip_id, from_stop_id, to_stop_id),
  CONSTRAINT fk_transport_trip_seg_cap_trip FOREIGN KEY (tenant_id, trip_id)
    REFERENCES transport.trips(tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT fk_transport_trip_seg_cap_from FOREIGN KEY (tenant_id, trip_id, from_stop_id)
    REFERENCES transport.trip_stops(tenant_id, trip_id, id) ON DELETE CASCADE,
  CONSTRAINT fk_transport_trip_seg_cap_to FOREIGN KEY (tenant_id, trip_id, to_stop_id)
    REFERENCES transport.trip_stops(tenant_id, trip_id, id) ON DELETE CASCADE,
  CONSTRAINT chk_transport_trip_seg_cap_non_neg CHECK (physical_capacity >= 0 AND planned_occupancy >= 0 AND confirmed_occupancy >= 0)
);

ALTER TABLE transport.trip_segment_capacity ENABLE ROW LEVEL SECURITY;
ALTER TABLE transport.trip_segment_capacity FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'transport' AND tablename = 'trip_segment_capacity' AND policyname = 'transport_trip_seg_cap_tenant_isolation'
  ) THEN
    CREATE POLICY transport_trip_seg_cap_tenant_isolation ON transport.trip_segment_capacity
      USING (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid)
      WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_transport_trip_seg_cap_trip
  ON transport.trip_segment_capacity (tenant_id, trip_id, segment_index);

-- 7. Seed de Permissões RBAC para Trips
INSERT INTO iam.permissions (code, resource, action, description)
VALUES
  ('trips:read', 'trips', 'read', 'Listar e visualizar viagens, paradas, alocações e capacidade por trecho'),
  ('trips:write', 'trips', 'write', 'Planejar viagens e gerenciar paradas, passageiros e alocações'),
  ('trips:confirm', 'trips', 'confirm', 'Confirmar viagens após validação de guards operacionais'),
  ('trips:dispatch', 'trips', 'dispatch', 'Despachar viagens e registrar execução operacional de paradas'),
  ('trips:admin', 'trips', 'admin', 'Cancelar ou encerrar excepcionalmente viagens confirmadas ou em andamento')
ON CONFLICT (code) DO NOTHING;
