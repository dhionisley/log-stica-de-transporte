CREATE SCHEMA IF NOT EXISTS safety;

-- 1. safety.occurrences (Ocorrências operacionais independentes do fechamento da Trip)
CREATE TABLE IF NOT EXISTS safety.occurrences (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE RESTRICT,
  trip_id uuid,
  vehicle_id uuid,
  driver_id uuid,
  employee_id uuid,
  category text NOT NULL,
  severity text NOT NULL,
  status text NOT NULL DEFAULT 'OPEN',
  description text NOT NULL,
  location geography(Point, 4326),
  occurred_at timestamptz NOT NULL DEFAULT now(),
  opened_by uuid,
  version bigint NOT NULL DEFAULT 1,
  CONSTRAINT uq_safety_occurrences_tenant_id_id UNIQUE (tenant_id, id),
  CONSTRAINT chk_safety_occurrences_category CHECK (
    category IN ('MECHANICAL_BREAKDOWN', 'TRAFFIC_DELAY', 'ACCIDENT', 'PASSENGER_INCIDENT', 'ROUTE_DEVIATION', 'SECURITY', 'OTHER')
  ),
  CONSTRAINT chk_safety_occurrences_severity CHECK (severity IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
  CONSTRAINT chk_safety_occurrences_status CHECK (status IN ('OPEN', 'IN_ANALYSIS', 'RESOLVED', 'CLOSED'))
);

ALTER TABLE safety.occurrences ENABLE ROW LEVEL SECURITY;
ALTER TABLE safety.occurrences FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'safety' AND tablename = 'occurrences' AND policyname = 'safety_occurrences_tenant_isolation'
  ) THEN
    CREATE POLICY safety_occurrences_tenant_isolation ON safety.occurrences
      USING (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid)
      WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid);
  END IF;
END $$;

-- 2. safety.occurrence_evidence (Evidências vinculadas em object storage)
CREATE TABLE IF NOT EXISTS safety.occurrence_evidence (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE RESTRICT,
  occurrence_id uuid NOT NULL,
  asset_ref text NOT NULL,
  mime_type text NOT NULL DEFAULT 'image/jpeg',
  caption text,
  uploaded_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_safety_occurrence_evidence_tenant_id_id UNIQUE (tenant_id, id),
  CONSTRAINT fk_safety_occurrence_evidence_occurrence FOREIGN KEY (tenant_id, occurrence_id)
    REFERENCES safety.occurrences(tenant_id, id) ON DELETE CASCADE
);

ALTER TABLE safety.occurrence_evidence ENABLE ROW LEVEL SECURITY;
ALTER TABLE safety.occurrence_evidence FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'safety' AND tablename = 'occurrence_evidence' AND policyname = 'safety_occurrence_evidence_tenant_isolation'
  ) THEN
    CREATE POLICY safety_occurrence_evidence_tenant_isolation ON safety.occurrence_evidence
      USING (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid)
      WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid);
  END IF;
END $$;

-- 3. safety.occurrence_actions (Timeline append-only de tratamento da ocorrência)
CREATE TABLE IF NOT EXISTS safety.occurrence_actions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE RESTRICT,
  occurrence_id uuid NOT NULL,
  action_type text NOT NULL,
  actor_id uuid,
  notes text,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_safety_occurrence_actions_tenant_id_id UNIQUE (tenant_id, id),
  CONSTRAINT fk_safety_occurrence_actions_occurrence FOREIGN KEY (tenant_id, occurrence_id)
    REFERENCES safety.occurrences(tenant_id, id) ON DELETE CASCADE
);

ALTER TABLE safety.occurrence_actions ENABLE ROW LEVEL SECURITY;
ALTER TABLE safety.occurrence_actions FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'safety' AND tablename = 'occurrence_actions' AND policyname = 'safety_occurrence_actions_tenant_isolation'
  ) THEN
    CREATE POLICY safety_occurrence_actions_tenant_isolation ON safety.occurrence_actions
      USING (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid)
      WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid);
  END IF;
END $$;

-- 4. safety.emergencies (Emergências / Botão de Pânico SOS prioritário e idempotente)
CREATE TABLE IF NOT EXISTS safety.emergencies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE RESTRICT,
  client_event_id uuid NOT NULL,
  initiator_type text NOT NULL,
  initiator_id uuid NOT NULL,
  trip_id uuid,
  work_service_id uuid,
  vehicle_id uuid,
  driver_id uuid,
  status text NOT NULL DEFAULT 'ACTIVE',
  priority text NOT NULL DEFAULT 'CRITICAL',
  activated_at timestamptz NOT NULL DEFAULT now(),
  activation_location geography(Point, 4326),
  resolved_at timestamptz,
  resolution_note text,
  closed_at timestamptz,
  version bigint NOT NULL DEFAULT 1,
  CONSTRAINT uq_safety_emergencies_tenant_id_id UNIQUE (tenant_id, id),
  CONSTRAINT uq_safety_emergencies_client_event UNIQUE (tenant_id, client_event_id),
  CONSTRAINT chk_safety_emergencies_initiator CHECK (initiator_type IN ('DRIVER', 'PASSENGER', 'OPERATOR')),
  CONSTRAINT chk_safety_emergencies_status CHECK (status IN ('ACTIVE', 'HANDLING', 'RESOLVED', 'CLOSED')),
  CONSTRAINT chk_safety_emergencies_priority CHECK (priority = 'CRITICAL')
);

ALTER TABLE safety.emergencies ENABLE ROW LEVEL SECURITY;
ALTER TABLE safety.emergencies FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'safety' AND tablename = 'emergencies' AND policyname = 'safety_emergencies_tenant_isolation'
  ) THEN
    CREATE POLICY safety_emergencies_tenant_isolation ON safety.emergencies
      USING (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid)
      WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid);
  END IF;
END $$;

-- 5. safety.emergency_passenger_snapshot (Passageiros a bordo no instante da ativação do SOS)
CREATE TABLE IF NOT EXISTS safety.emergency_passenger_snapshot (
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE RESTRICT,
  emergency_id uuid NOT NULL,
  trip_passenger_id uuid NOT NULL,
  employee_id uuid NOT NULL,
  PRIMARY KEY (tenant_id, emergency_id, trip_passenger_id),
  CONSTRAINT fk_safety_emergency_snapshot_emergency FOREIGN KEY (tenant_id, emergency_id)
    REFERENCES safety.emergencies(tenant_id, id) ON DELETE CASCADE
);

ALTER TABLE safety.emergency_passenger_snapshot ENABLE ROW LEVEL SECURITY;
ALTER TABLE safety.emergency_passenger_snapshot FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'safety' AND tablename = 'emergency_passenger_snapshot' AND policyname = 'safety_emergency_snapshot_tenant_isolation'
  ) THEN
    CREATE POLICY safety_emergency_snapshot_tenant_isolation ON safety.emergency_passenger_snapshot
      USING (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid)
      WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid);
  END IF;
END $$;

-- 6. safety.emergency_actions (Log append-only de resposta à emergência)
CREATE TABLE IF NOT EXISTS safety.emergency_actions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE RESTRICT,
  emergency_id uuid NOT NULL,
  action_type text NOT NULL,
  actor_id uuid,
  notes text,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  location geography(Point, 4326),
  CONSTRAINT uq_safety_emergency_actions_tenant_id_id UNIQUE (tenant_id, id),
  CONSTRAINT fk_safety_emergency_actions_emergency FOREIGN KEY (tenant_id, emergency_id)
    REFERENCES safety.emergencies(tenant_id, id) ON DELETE CASCADE
);

ALTER TABLE safety.emergency_actions ENABLE ROW LEVEL SECURITY;
ALTER TABLE safety.emergency_actions FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'safety' AND tablename = 'emergency_actions' AND policyname = 'safety_emergency_actions_tenant_isolation'
  ) THEN
    CREATE POLICY safety_emergency_actions_tenant_isolation ON safety.emergency_actions
      USING (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid)
      WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid);
  END IF;
END $$;

-- 7. Seed RBAC para Safety (Occurrences & Emergency SOS)
INSERT INTO iam.permissions (code, resource, action, description)
VALUES
  ('safety:read', 'safety', 'read', 'Visualizar ocorrências operacionais e emergências SOS'),
  ('safety:occurrence:write', 'safety', 'occurrence_write', 'Abrir, analisar, resolver e encerrar ocorrências operacionais'),
  ('safety:sos:trigger', 'safety', 'sos_trigger', 'Acionar botão de emergência SOS como motorista ou passageiro'),
  ('safety:sos:respond', 'safety', 'sos_respond', 'Reconhecer, resolver e fechar formalmente emergências SOS')
ON CONFLICT (code) DO NOTHING;
