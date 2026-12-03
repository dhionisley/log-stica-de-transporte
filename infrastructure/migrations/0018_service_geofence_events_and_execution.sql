-- 1. Expandir service.work_services com estados de execução (READY_TO_START, ACTIVE) e subestado de geofence
ALTER TABLE service.work_services
  DROP CONSTRAINT IF EXISTS chk_service_work_services_status;

ALTER TABLE service.work_services
  ADD CONSTRAINT chk_service_work_services_status CHECK (
    status IN (
      'OFFERED',
      'ACCEPTED',
      'READY_TO_START',
      'ACTIVE',
      'REFUSED',
      'EXPIRED',
      'WITHDRAWAL_REQUESTED',
      'CANCELLED',
      'COMPLETED'
    )
  );

ALTER TABLE service.work_services
  ADD COLUMN IF NOT EXISTS geofence_state text NOT NULL DEFAULT 'UNKNOWN';

ALTER TABLE service.work_services
  DROP CONSTRAINT IF EXISTS chk_service_work_services_geofence_state;

ALTER TABLE service.work_services
  ADD CONSTRAINT chk_service_work_services_geofence_state CHECK (
    geofence_state IN ('UNKNOWN', 'INSIDE_GEOFENCE', 'OUTSIDE_GEOFENCE')
  );

ALTER TABLE service.work_services
  ADD COLUMN IF NOT EXISTS actual_start_at timestamptz,
  ADD COLUMN IF NOT EXISTS actual_end_at timestamptz;

-- 2. service.service_attendance (Registro operacional corrente de presença/execução)
CREATE TABLE IF NOT EXISTS service.service_attendance (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE RESTRICT,
  work_service_id uuid NOT NULL,
  started_at_device timestamptz,
  started_at_server timestamptz,
  completed_at_device timestamptz,
  completed_at_server timestamptz,
  start_location geography(Point, 4326),
  completion_location geography(Point, 4326),
  transport_delay_evidence_trip_id uuid,
  admin_exception_reason text,
  status text NOT NULL DEFAULT 'ACTIVE',
  version bigint NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_service_attendance_tenant_id_id UNIQUE (tenant_id, id),
  CONSTRAINT uq_service_attendance_work_service UNIQUE (tenant_id, work_service_id),
  CONSTRAINT fk_service_attendance_work_service FOREIGN KEY (tenant_id, work_service_id)
    REFERENCES service.work_services(tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT chk_service_attendance_status CHECK (status IN ('ACTIVE', 'COMPLETED', 'ADMIN_COMPLETED'))
);

ALTER TABLE service.service_attendance ENABLE ROW LEVEL SECURITY;
ALTER TABLE service.service_attendance FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'service' AND tablename = 'service_attendance' AND policyname = 'service_attendance_tenant_isolation'
  ) THEN
    CREATE POLICY service_attendance_tenant_isolation ON service.service_attendance
      USING (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid)
      WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid);
  END IF;
END $$;

-- 3. service.geofence_events (Log append-only de eventos geográficos de execução de serviço)
CREATE TABLE IF NOT EXISTS service.geofence_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE RESTRICT,
  work_service_id uuid NOT NULL,
  employee_id uuid NOT NULL,
  event_type text NOT NULL,
  recorded_at_device timestamptz NOT NULL,
  received_at_server timestamptz NOT NULL DEFAULT now(),
  location geography(Point, 4326) NOT NULL,
  accuracy_m double precision,
  transport_delay_evidence_trip_id uuid,
  escalation_level text NOT NULL DEFAULT 'NONE',
  blame_assigned boolean NOT NULL DEFAULT false,
  reason text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  CONSTRAINT uq_service_geofence_events_tenant_id_id UNIQUE (tenant_id, id),
  CONSTRAINT fk_service_geofence_events_work_service FOREIGN KEY (tenant_id, work_service_id)
    REFERENCES service.work_services(tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT fk_service_geofence_events_employee FOREIGN KEY (tenant_id, employee_id)
    REFERENCES workforce.employees(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT chk_service_geofence_events_type CHECK (
    event_type IN ('START_VALIDATED', 'ENTER', 'EXIT', 'RETURN', 'COMPLETE_VALIDATED')
  ),
  CONSTRAINT chk_service_geofence_events_escalation CHECK (
    escalation_level IN ('NONE', 'NOTIFY_SUPERVISOR', 'ESCALATE_CLIENT')
  ),
  CONSTRAINT chk_service_geofence_events_no_auto_blame CHECK (blame_assigned = false)
);

ALTER TABLE service.geofence_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE service.geofence_events FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'service' AND tablename = 'geofence_events' AND policyname = 'service_geofence_events_tenant_isolation'
  ) THEN
    CREATE POLICY service_geofence_events_tenant_isolation ON service.geofence_events
      USING (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid)
      WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_service_geofence_events_service
  ON service.geofence_events (tenant_id, work_service_id, recorded_at_device ASC);

-- 4. service.geofence_escalation_policies (Escalonamento configurável por empresa cliente sem culpa automática)
CREATE TABLE IF NOT EXISTS service.geofence_escalation_policies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE RESTRICT,
  client_company_id uuid NOT NULL,
  notify_after_seconds integer NOT NULL DEFAULT 300,
  escalate_after_seconds integer NOT NULL DEFAULT 900,
  notify_supervisor boolean NOT NULL DEFAULT true,
  notify_client_company boolean NOT NULL DEFAULT true,
  auto_blame_prohibited boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_service_escalation_policy_company UNIQUE (tenant_id, client_company_id),
  CONSTRAINT fk_service_escalation_policy_company FOREIGN KEY (tenant_id, client_company_id)
    REFERENCES crm.client_companies(tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT chk_service_escalation_thresholds CHECK (
    notify_after_seconds >= 0 AND escalate_after_seconds >= notify_after_seconds
  ),
  CONSTRAINT chk_service_escalation_no_auto_blame CHECK (auto_blame_prohibited = true)
);

ALTER TABLE service.geofence_escalation_policies ENABLE ROW LEVEL SECURITY;
ALTER TABLE service.geofence_escalation_policies FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'service' AND tablename = 'geofence_escalation_policies' AND policyname = 'service_geofence_escalation_policies_tenant_isolation'
  ) THEN
    CREATE POLICY service_geofence_escalation_policies_tenant_isolation ON service.geofence_escalation_policies
      USING (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid)
      WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid);
  END IF;
END $$;

-- 5. Seed RBAC para Execução de Serviço & Geofence
INSERT INTO iam.permissions (code, resource, action, description)
VALUES
  ('work_services:execute', 'work_services', 'execute', 'Iniciar, encerrar e registrar eventos de geofence de um serviço de trabalho'),
  ('work_services:geofence:admin', 'work_services', 'geofence_admin', 'Configurar políticas de escalonamento de geofence e aplicar exceções administrativas')
ON CONFLICT (code) DO NOTHING;
