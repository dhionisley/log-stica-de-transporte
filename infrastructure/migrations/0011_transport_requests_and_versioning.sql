CREATE SCHEMA IF NOT EXISTS transport;

-- 1. transport.transport_requests (Identidade e ciclo de vida da solicitação de transporte)
CREATE TABLE IF NOT EXISTS transport.transport_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE RESTRICT,
  client_company_id uuid NOT NULL,
  current_version_no integer NOT NULL DEFAULT 1,
  status text NOT NULL DEFAULT 'DRAFT',
  submitted_by uuid,
  submitted_at timestamptz,
  confirmed_by uuid,
  confirmed_at timestamptz,
  rejected_by uuid,
  rejected_at timestamptz,
  rejection_reason text,
  cancelled_by uuid,
  cancelled_at timestamptz,
  cancellation_reason text,
  version bigint NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_transport_requests_tenant_id_id UNIQUE (tenant_id, id),
  CONSTRAINT fk_transport_requests_company FOREIGN KEY (tenant_id, client_company_id)
    REFERENCES crm.client_companies(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT chk_transport_requests_status CHECK (status IN ('DRAFT', 'SUBMITTED', 'CONFIRMED', 'REJECTED', 'CANCELLED')),
  CONSTRAINT chk_transport_requests_version_no CHECK (current_version_no >= 1)
);

ALTER TABLE transport.transport_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE transport.transport_requests FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'transport' AND tablename = 'transport_requests' AND policyname = 'transport_requests_tenant_isolation'
  ) THEN
    CREATE POLICY transport_requests_tenant_isolation ON transport.transport_requests
      USING (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid)
      WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_transport_requests_company_status
  ON transport.transport_requests (tenant_id, client_company_id, status);

CREATE INDEX IF NOT EXISTS idx_transport_requests_status_created
  ON transport.transport_requests (tenant_id, status, created_at DESC);

-- 2. transport.transport_request_versions (Versões imutáveis de cada solicitação)
CREATE TABLE IF NOT EXISTS transport.transport_request_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE RESTRICT,
  transport_request_id uuid NOT NULL,
  version_no integer NOT NULL,
  requested_pickup_at timestamptz NOT NULL,
  requested_arrival_at timestamptz,
  pickup_location_id uuid,
  destination_location_id uuid,
  change_summary text,
  created_by uuid,
  payload_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_transport_request_versions_tenant_id_id UNIQUE (tenant_id, id),
  CONSTRAINT uq_transport_request_versions_req_ver UNIQUE (tenant_id, transport_request_id, version_no),
  CONSTRAINT fk_transport_request_versions_request FOREIGN KEY (tenant_id, transport_request_id)
    REFERENCES transport.transport_requests(tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT fk_transport_request_versions_pickup_loc FOREIGN KEY (tenant_id, pickup_location_id)
    REFERENCES service.service_locations(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_transport_request_versions_dest_loc FOREIGN KEY (tenant_id, destination_location_id)
    REFERENCES service.service_locations(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT chk_transport_request_versions_no CHECK (version_no >= 1),
  CONSTRAINT chk_transport_request_versions_arrival CHECK (requested_arrival_at IS NULL OR requested_arrival_at > requested_pickup_at)
);

ALTER TABLE transport.transport_request_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE transport.transport_request_versions FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'transport' AND tablename = 'transport_request_versions' AND policyname = 'transport_request_versions_tenant_isolation'
  ) THEN
    CREATE POLICY transport_request_versions_tenant_isolation ON transport.transport_request_versions
      USING (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid)
      WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_transport_request_versions_lookup
  ON transport.transport_request_versions (tenant_id, transport_request_id, version_no);

-- 3. transport.requested_passengers (Passageiros vinculados a uma versão específica)
CREATE TABLE IF NOT EXISTS transport.requested_passengers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE RESTRICT,
  request_version_id uuid NOT NULL,
  employee_id uuid NOT NULL,
  pickup_location_id uuid,
  destination_location_id uuid,
  special_requirements jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_transport_requested_passengers_tenant_id_id UNIQUE (tenant_id, id),
  CONSTRAINT uq_transport_requested_passengers_ver_emp UNIQUE (tenant_id, request_version_id, employee_id),
  CONSTRAINT fk_transport_requested_passengers_version FOREIGN KEY (tenant_id, request_version_id)
    REFERENCES transport.transport_request_versions(tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT fk_transport_requested_passengers_employee FOREIGN KEY (tenant_id, employee_id)
    REFERENCES workforce.employees(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_transport_requested_passengers_pickup_loc FOREIGN KEY (tenant_id, pickup_location_id)
    REFERENCES service.service_locations(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_transport_requested_passengers_dest_loc FOREIGN KEY (tenant_id, destination_location_id)
    REFERENCES service.service_locations(tenant_id, id) ON DELETE RESTRICT
);

ALTER TABLE transport.requested_passengers ENABLE ROW LEVEL SECURITY;
ALTER TABLE transport.requested_passengers FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'transport' AND tablename = 'requested_passengers' AND policyname = 'transport_requested_passengers_tenant_isolation'
  ) THEN
    CREATE POLICY transport_requested_passengers_tenant_isolation ON transport.requested_passengers
      USING (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid)
      WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_transport_requested_passengers_version
  ON transport.requested_passengers (tenant_id, request_version_id);

-- 4. transport.request_version_changes (Diff estruturado entre versões consecutivas)
CREATE TABLE IF NOT EXISTS transport.request_version_changes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE RESTRICT,
  request_version_id uuid NOT NULL,
  field_path text NOT NULL,
  old_value jsonb,
  new_value jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_transport_req_ver_changes_tenant_id_id UNIQUE (tenant_id, id),
  CONSTRAINT fk_transport_req_ver_changes_version FOREIGN KEY (tenant_id, request_version_id)
    REFERENCES transport.transport_request_versions(tenant_id, id) ON DELETE CASCADE
);

ALTER TABLE transport.request_version_changes ENABLE ROW LEVEL SECURITY;
ALTER TABLE transport.request_version_changes FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'transport' AND tablename = 'request_version_changes' AND policyname = 'transport_req_ver_changes_tenant_isolation'
  ) THEN
    CREATE POLICY transport_req_ver_changes_tenant_isolation ON transport.request_version_changes
      USING (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid)
      WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_transport_req_ver_changes_version
  ON transport.request_version_changes (tenant_id, request_version_id);

-- 5. Seed de Permissões RBAC para Transport Requests
INSERT INTO iam.permissions (code, resource, action, description)
VALUES
  ('transport_requests:read', 'transport_requests', 'read', 'Listar e visualizar solicitações de transporte, versões e diffs'),
  ('transport_requests:write', 'transport_requests', 'write', 'Criar, revisar e submeter solicitações de transporte'),
  ('transport_requests:review', 'transport_requests', 'review', 'Confirmar ou rejeitar solicitações de transporte submetidas'),
  ('transport_requests:admin', 'transport_requests', 'admin', 'Gerenciar cancelamentos e governança de solicitações de transporte')
ON CONFLICT (code) DO NOTHING;
