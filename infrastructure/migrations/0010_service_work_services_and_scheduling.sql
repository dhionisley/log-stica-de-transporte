-- 1. service.work_services (Escalas e serviços de trabalho de colaboradores)
CREATE TABLE IF NOT EXISTS service.work_services (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE RESTRICT,
  client_company_id uuid NOT NULL,
  employee_id uuid NOT NULL,
  location_id uuid NOT NULL,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  acceptance_deadline timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'OFFERED',
  created_by uuid,
  version bigint NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_service_work_services_tenant_id_id UNIQUE (tenant_id, id),
  CONSTRAINT fk_service_work_services_company FOREIGN KEY (tenant_id, client_company_id)
    REFERENCES crm.client_companies(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_service_work_services_employee FOREIGN KEY (tenant_id, employee_id)
    REFERENCES workforce.employees(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_service_work_services_location FOREIGN KEY (tenant_id, location_id)
    REFERENCES service.service_locations(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT chk_service_work_services_status CHECK (status IN ('OFFERED', 'ACCEPTED', 'REFUSED', 'EXPIRED', 'CANCELLED', 'COMPLETED')),
  CONSTRAINT chk_service_work_services_dates CHECK (ends_at > starts_at)
);

ALTER TABLE service.work_services ENABLE ROW LEVEL SECURITY;
ALTER TABLE service.work_services FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies 
    WHERE schemaname = 'service' AND tablename = 'work_services' AND policyname = 'service_work_services_tenant_isolation'
  ) THEN
    CREATE POLICY service_work_services_tenant_isolation ON service.work_services
      USING (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid)
      WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_service_work_services_employee_schedule 
  ON service.work_services (tenant_id, employee_id, starts_at);

CREATE INDEX IF NOT EXISTS idx_service_work_services_company 
  ON service.work_services (tenant_id, client_company_id, status);

CREATE INDEX IF NOT EXISTS idx_service_work_services_status_dates 
  ON service.work_services (tenant_id, status, starts_at);

-- 2. service.service_acceptances (Histórico imutável de aceite e recusa de colaboradores)
CREATE TABLE IF NOT EXISTS service.service_acceptances (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE RESTRICT,
  work_service_id uuid NOT NULL,
  decision text NOT NULL,
  reason text,
  actor_id uuid,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  source text NOT NULL DEFAULT 'MOBILE_APP',
  CONSTRAINT uq_service_acceptances_tenant_id_id UNIQUE (tenant_id, id),
  CONSTRAINT fk_service_acceptances_work_service FOREIGN KEY (tenant_id, work_service_id)
    REFERENCES service.work_services(tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT chk_service_acceptances_decision CHECK (decision IN ('ACCEPT', 'REFUSE')),
  CONSTRAINT chk_service_acceptances_source CHECK (source IN ('MOBILE_APP', 'WEB', 'ADMIN_OVERRIDE'))
);

ALTER TABLE service.service_acceptances ENABLE ROW LEVEL SECURITY;
ALTER TABLE service.service_acceptances FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies 
    WHERE schemaname = 'service' AND tablename = 'service_acceptances' AND policyname = 'service_acceptances_tenant_isolation'
  ) THEN
    CREATE POLICY service_acceptances_tenant_isolation ON service.service_acceptances
      USING (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid)
      WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_service_acceptances_service 
  ON service.service_acceptances (tenant_id, work_service_id, occurred_at);

-- 3. service.withdrawal_requests (Solicitações de desistência/desligamento de escala aceita)
CREATE TABLE IF NOT EXISTS service.withdrawal_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE RESTRICT,
  work_service_id uuid NOT NULL,
  requested_by uuid NOT NULL,
  reason text NOT NULL,
  status text NOT NULL DEFAULT 'PENDING',
  reviewed_by uuid,
  reviewed_at timestamptz,
  review_reason text,
  version bigint NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_service_withdrawals_tenant_id_id UNIQUE (tenant_id, id),
  CONSTRAINT fk_service_withdrawals_work_service FOREIGN KEY (tenant_id, work_service_id)
    REFERENCES service.work_services(tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT chk_service_withdrawals_status CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED'))
);

ALTER TABLE service.withdrawal_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE service.withdrawal_requests FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies 
    WHERE schemaname = 'service' AND tablename = 'withdrawal_requests' AND policyname = 'service_withdrawals_tenant_isolation'
  ) THEN
    CREATE POLICY service_withdrawals_tenant_isolation ON service.withdrawal_requests
      USING (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid)
      WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_service_withdrawals_service 
  ON service.withdrawal_requests (tenant_id, work_service_id, status);

-- 4. Seed de Permissões RBAC para Serviços e Escalas
INSERT INTO iam.permissions (code, resource, action, description)
VALUES
  ('services:read', 'services', 'read', 'Listar e visualizar escalas e serviços de trabalho'),
  ('services:write', 'services', 'write', 'Agendar e atualizar escalas de colaboradores'),
  ('services:admin', 'services', 'admin', 'Gerenciar cancelamentos e aprovar desistências de escalas'),
  ('services:accept', 'services', 'accept', 'Manifestar aceite ou recusa a ofertas de escalas')
ON CONFLICT (code) DO NOTHING;
