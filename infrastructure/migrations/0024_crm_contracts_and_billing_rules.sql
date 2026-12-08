-- Milestone M11.1: Versioned Commercial Contracts & Controlled Billing DSL (schema crm)

-- 1. crm.contracts
CREATE TABLE IF NOT EXISTS crm.contracts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE RESTRICT,
  client_company_id uuid NOT NULL,
  contract_number text,
  title text NOT NULL,
  status text NOT NULL DEFAULT 'DRAFT',
  version bigint NOT NULL DEFAULT 1,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_crm_contracts_tenant_id_id UNIQUE (tenant_id, id),
  CONSTRAINT fk_crm_contracts_client_company FOREIGN KEY (tenant_id, client_company_id)
    REFERENCES crm.client_companies(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT chk_crm_contracts_status CHECK (status IN ('DRAFT', 'ACTIVE', 'SUSPENDED', 'TERMINATED'))
);

ALTER TABLE crm.contracts ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm.contracts FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'crm' AND tablename = 'contracts' AND policyname = 'crm_contracts_tenant_isolation'
  ) THEN
    CREATE POLICY crm_contracts_tenant_isolation ON crm.contracts
      USING (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid)
      WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid);
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_crm_contracts_tenant_number
  ON crm.contracts (tenant_id, contract_number)
  WHERE contract_number IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_crm_contracts_client
  ON crm.contracts (tenant_id, client_company_id, status);

-- 2. crm.contract_versions (Imutável após ativação/uso)
CREATE TABLE IF NOT EXISTS crm.contract_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE RESTRICT,
  contract_id uuid NOT NULL,
  version_number integer NOT NULL,
  valid_from timestamptz NOT NULL,
  valid_to timestamptz,
  billing_cycle_type text NOT NULL DEFAULT 'MONTHLY',
  currency_code text NOT NULL DEFAULT 'BRL',
  rounding_mode text NOT NULL DEFAULT 'HALF_UP',
  status text NOT NULL DEFAULT 'DRAFT',
  rules_snapshot jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_by uuid,
  activated_by uuid,
  activated_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_crm_contract_versions_tenant_id_id UNIQUE (tenant_id, id),
  CONSTRAINT uq_crm_contract_versions_contract_ver UNIQUE (tenant_id, contract_id, version_number),
  CONSTRAINT fk_crm_contract_versions_contract FOREIGN KEY (tenant_id, contract_id)
    REFERENCES crm.contracts(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT chk_crm_contract_versions_number CHECK (version_number >= 1),
  CONSTRAINT chk_crm_contract_versions_dates CHECK (valid_to IS NULL OR valid_to > valid_from),
  CONSTRAINT chk_crm_contract_versions_cycle CHECK (
    billing_cycle_type IN ('WEEKLY', 'BIWEEKLY', 'MONTHLY', 'CUSTOM')
  ),
  CONSTRAINT chk_crm_contract_versions_rounding CHECK (
    rounding_mode IN ('HALF_UP', 'HALF_EVEN', 'UP', 'DOWN')
  ),
  CONSTRAINT chk_crm_contract_versions_status CHECK (
    status IN ('DRAFT', 'ACTIVE', 'SUPERSEDED', 'EXPIRED')
  )
);

ALTER TABLE crm.contract_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm.contract_versions FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'crm' AND tablename = 'contract_versions' AND policyname = 'crm_contract_versions_tenant_isolation'
  ) THEN
    CREATE POLICY crm_contract_versions_tenant_isolation ON crm.contract_versions
      USING (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid)
      WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_crm_contract_versions_effective
  ON crm.contract_versions (tenant_id, contract_id, status, valid_from, valid_to);

-- 3. crm.billing_rules (DSL declarativa controlada por versão)
CREATE TABLE IF NOT EXISTS crm.billing_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE RESTRICT,
  contract_version_id uuid NOT NULL,
  rule_code text NOT NULL,
  rule_type text NOT NULL,
  priority integer NOT NULL DEFAULT 100,
  parameters jsonb NOT NULL,
  status text NOT NULL DEFAULT 'ACTIVE',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_crm_billing_rules_tenant_id_id UNIQUE (tenant_id, id),
  CONSTRAINT uq_crm_billing_rules_version_code UNIQUE (tenant_id, contract_version_id, rule_code),
  CONSTRAINT fk_crm_billing_rules_version FOREIGN KEY (tenant_id, contract_version_id)
    REFERENCES crm.contract_versions(tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT chk_crm_billing_rules_type CHECK (
    rule_type IN ('PER_PASSENGER', 'PER_TRIP', 'PER_KM', 'PER_VEHICLE_DAY', 'PER_TIME', 'FIXED', 'COMPOSITE')
  ),
  CONSTRAINT chk_crm_billing_rules_priority CHECK (priority >= 1),
  CONSTRAINT chk_crm_billing_rules_status CHECK (status IN ('ACTIVE', 'INACTIVE'))
);

ALTER TABLE crm.billing_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm.billing_rules FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'crm' AND tablename = 'billing_rules' AND policyname = 'crm_billing_rules_tenant_isolation'
  ) THEN
    CREATE POLICY crm_billing_rules_tenant_isolation ON crm.billing_rules
      USING (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid)
      WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_crm_billing_rules_version
  ON crm.billing_rules (tenant_id, contract_version_id, priority ASC);

-- 4. Seed de Permissões RBAC para Contratos e Billing DSL
INSERT INTO iam.permissions (code, resource, action, description)
VALUES
  ('contracts:read', 'contracts', 'read', 'Visualizar contratos comerciais, versões e regras de faturamento'),
  ('contracts:write', 'contracts', 'write', 'Criar contratos comerciais e rascunhos de versões/regras'),
  ('contracts:activate', 'contracts', 'activate', 'Validar e ativar versões imutáveis de contratos comerciais')
ON CONFLICT (code) DO NOTHING;
