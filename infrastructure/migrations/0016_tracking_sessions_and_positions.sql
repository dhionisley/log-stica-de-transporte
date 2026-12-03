CREATE SCHEMA IF NOT EXISTS tracking;

-- 1. tracking.operational_tracking_sessions (Controle de contexto autorizado LGPD)
CREATE TABLE IF NOT EXISTS tracking.operational_tracking_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE RESTRICT,
  subject_type text NOT NULL,
  subject_id uuid NOT NULL,
  context_type text NOT NULL,
  context_id uuid NOT NULL,
  vehicle_id uuid,
  started_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz,
  authorization_reason text NOT NULL,
  status text NOT NULL DEFAULT 'ACTIVE',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_tracking_sessions_tenant_id_id UNIQUE (tenant_id, id),
  CONSTRAINT chk_tracking_sessions_subject_type CHECK (subject_type IN ('VEHICLE', 'DRIVER', 'EMPLOYEE')),
  CONSTRAINT chk_tracking_sessions_context_type CHECK (context_type IN ('TRIP', 'WORK_SERVICE')),
  CONSTRAINT chk_tracking_sessions_status CHECK (status IN ('ACTIVE', 'CLOSED'))
);

ALTER TABLE tracking.operational_tracking_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE tracking.operational_tracking_sessions FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'tracking' AND tablename = 'operational_tracking_sessions' AND policyname = 'tracking_sessions_tenant_isolation'
  ) THEN
    CREATE POLICY tracking_sessions_tenant_isolation ON tracking.operational_tracking_sessions
      USING (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid)
      WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_tracking_sessions_context
  ON tracking.operational_tracking_sessions (tenant_id, context_type, context_id, status);

-- 2. tracking.position_events (Log append-only dedicado de posições GPS com deduplicação)
CREATE TABLE IF NOT EXISTS tracking.position_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE RESTRICT,
  session_id uuid NOT NULL,
  position_id uuid NOT NULL,
  subject_type text NOT NULL,
  subject_id uuid NOT NULL,
  trip_id uuid,
  work_service_id uuid,
  vehicle_id uuid,
  recorded_at_device timestamptz NOT NULL,
  received_at_server timestamptz NOT NULL DEFAULT now(),
  point geography(Point, 4326) NOT NULL,
  accuracy_m double precision,
  speed_mps double precision,
  heading_deg double precision,
  operational_context text NOT NULL,
  device_id uuid,
  sequence_no integer,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  CONSTRAINT uq_tracking_position_events_dedup UNIQUE (tenant_id, position_id),
  CONSTRAINT fk_tracking_position_events_session FOREIGN KEY (tenant_id, session_id)
    REFERENCES tracking.operational_tracking_sessions(tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT chk_tracking_position_events_subject CHECK (subject_type IN ('VEHICLE', 'DRIVER', 'EMPLOYEE'))
);

ALTER TABLE tracking.position_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE tracking.position_events FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'tracking' AND tablename = 'position_events' AND policyname = 'tracking_position_events_tenant_isolation'
  ) THEN
    CREATE POLICY tracking_position_events_tenant_isolation ON tracking.position_events
      USING (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid)
      WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_tracking_position_events_session_time
  ON tracking.position_events (tenant_id, session_id, recorded_at_device ASC);

CREATE INDEX IF NOT EXISTS idx_tracking_position_events_trip_time
  ON tracking.position_events (tenant_id, trip_id, received_at_server DESC);

CREATE INDEX IF NOT EXISTS idx_tracking_position_events_retention
  ON tracking.position_events (tenant_id, received_at_server ASC);

-- 3. tracking.current_positions (Projeção materializada da última posição por sujeito operacional)
CREATE TABLE IF NOT EXISTS tracking.current_positions (
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE RESTRICT,
  subject_type text NOT NULL,
  subject_id uuid NOT NULL,
  trip_id uuid,
  vehicle_id uuid,
  recorded_at_device timestamptz NOT NULL,
  received_at_server timestamptz NOT NULL DEFAULT now(),
  point geography(Point, 4326) NOT NULL,
  accuracy_m double precision,
  speed_mps double precision,
  heading_deg double precision,
  source text NOT NULL DEFAULT 'MOBILE_DRIVER',
  PRIMARY KEY (tenant_id, subject_type, subject_id),
  CONSTRAINT chk_tracking_current_positions_subject CHECK (subject_type IN ('VEHICLE', 'DRIVER', 'EMPLOYEE')),
  CONSTRAINT chk_tracking_current_positions_source CHECK (source IN ('MOBILE_DRIVER', 'MOBILE_EMPLOYEE', 'TELEMETRY_DEVICE'))
);

ALTER TABLE tracking.current_positions ENABLE ROW LEVEL SECURITY;
ALTER TABLE tracking.current_positions FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'tracking' AND tablename = 'current_positions' AND policyname = 'tracking_current_positions_tenant_isolation'
  ) THEN
    CREATE POLICY tracking_current_positions_tenant_isolation ON tracking.current_positions
      USING (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid)
      WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_tracking_current_positions_point
  ON tracking.current_positions USING GIST (point);

-- 4. Seed RBAC para Tracking
INSERT INTO iam.permissions (code, resource, action, description)
VALUES
  ('tracking:read', 'tracking', 'read', 'Consultar sessões de rastreamento, trajetórias e posições correntes'),
  ('tracking:ingest', 'tracking', 'ingest', 'Enviar telemetria GPS em lote dentro de sessão operacional ativa'),
  ('tracking:session:manage', 'tracking', 'session_manage', 'Abrir e encerrar sessões operacionais autorizadas de rastreamento'),
  ('tracking:passenger:read', 'tracking', 'passenger_read', 'Visualizar posição exclusivamente do veículo atribuído à própria viagem ativa')
ON CONFLICT (code) DO NOTHING;
