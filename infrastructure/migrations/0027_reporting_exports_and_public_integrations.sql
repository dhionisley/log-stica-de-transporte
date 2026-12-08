-- Milestone M13: Reporting Projections, Scoped Exports, Public API v1 Keys, Signed Webhooks & Notification Intents

CREATE SCHEMA IF NOT EXISTS reporting;

-- 1. reporting.daily_operational_kpis (Projeção materializada operacional por tenant/data/empresa)
CREATE TABLE IF NOT EXISTS reporting.daily_operational_kpis (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE RESTRICT,
  kpi_date date NOT NULL,
  client_company_id uuid,
  trips_planned integer NOT NULL DEFAULT 0,
  trips_completed integer NOT NULL DEFAULT 0,
  trips_cancelled integer NOT NULL DEFAULT 0,
  passengers_expected integer NOT NULL DEFAULT 0,
  passengers_no_show integer NOT NULL DEFAULT 0,
  emergencies_triggered integer NOT NULL DEFAULT 0,
  active_vehicles integer NOT NULL DEFAULT 0,
  refreshed_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_reporting_daily_ops_tenant_id_id UNIQUE (tenant_id, id),
  CONSTRAINT fk_reporting_daily_ops_client FOREIGN KEY (tenant_id, client_company_id)
    REFERENCES crm.client_companies(tenant_id, id) ON DELETE CASCADE
);

ALTER TABLE reporting.daily_operational_kpis ENABLE ROW LEVEL SECURITY;
ALTER TABLE reporting.daily_operational_kpis FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'reporting' AND tablename = 'daily_operational_kpis' AND policyname = 'reporting_daily_ops_tenant_isolation'
  ) THEN
    CREATE POLICY reporting_daily_ops_tenant_isolation ON reporting.daily_operational_kpis
      USING (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid)
      WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid);
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_reporting_daily_ops_key
  ON reporting.daily_operational_kpis (tenant_id, kpi_date, COALESCE(client_company_id, '00000000-0000-0000-0000-000000000000'::uuid));

-- 2. reporting.financial_kpi_snapshots (Projeção financeira exata em numeric(19,4))
CREATE TABLE IF NOT EXISTS reporting.financial_kpi_snapshots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE RESTRICT,
  snapshot_date date NOT NULL,
  client_company_id uuid,
  currency_code text NOT NULL DEFAULT 'BRL',
  billed_amount numeric(19,4) NOT NULL DEFAULT 0.0000,
  received_amount numeric(19,4) NOT NULL DEFAULT 0.0000,
  pending_amount numeric(19,4) NOT NULL DEFAULT 0.0000,
  disputed_amount numeric(19,4) NOT NULL DEFAULT 0.0000,
  invoice_count integer NOT NULL DEFAULT 0,
  refreshed_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_reporting_fin_kpi_tenant_id_id UNIQUE (tenant_id, id),
  CONSTRAINT fk_reporting_fin_kpi_client FOREIGN KEY (tenant_id, client_company_id)
    REFERENCES crm.client_companies(tenant_id, id) ON DELETE CASCADE
);

ALTER TABLE reporting.financial_kpi_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE reporting.financial_kpi_snapshots FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'reporting' AND tablename = 'financial_kpi_snapshots' AND policyname = 'reporting_fin_kpi_tenant_isolation'
  ) THEN
    CREATE POLICY reporting_fin_kpi_tenant_isolation ON reporting.financial_kpi_snapshots
      USING (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid)
      WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid);
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_reporting_fin_kpi_key
  ON reporting.financial_kpi_snapshots (tenant_id, snapshot_date, currency_code, COALESCE(client_company_id, '00000000-0000-0000-0000-000000000000'::uuid));

-- 3. reporting.export_jobs (Exportações assíncronas CSV/JSON/PDF_SUMMARY e Portabilidade do Tenant)
CREATE TABLE IF NOT EXISTS reporting.export_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE RESTRICT,
  export_type text NOT NULL,
  format text NOT NULL,
  scope_client_company_id uuid,
  status text NOT NULL DEFAULT 'PENDING',
  row_count integer NOT NULL DEFAULT 0,
  content_sha256 text,
  content_text text,
  requested_by uuid,
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_reporting_export_jobs_tenant_id_id UNIQUE (tenant_id, id),
  CONSTRAINT fk_reporting_export_jobs_client FOREIGN KEY (tenant_id, scope_client_company_id)
    REFERENCES crm.client_companies(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT chk_reporting_export_type CHECK (
    export_type IN ('OPERATIONAL_TRIPS', 'FINANCIAL_INVOICES', 'TENANT_PORTABILITY')
  ),
  CONSTRAINT chk_reporting_export_format CHECK (
    format IN ('CSV', 'JSON', 'PDF_SUMMARY')
  ),
  CONSTRAINT chk_reporting_export_status CHECK (
    status IN ('PENDING', 'COMPLETED', 'FAILED')
  )
);

ALTER TABLE reporting.export_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE reporting.export_jobs FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'reporting' AND tablename = 'export_jobs' AND policyname = 'reporting_export_jobs_tenant_isolation'
  ) THEN
    CREATE POLICY reporting_export_jobs_tenant_isolation ON reporting.export_jobs
      USING (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid)
      WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid);
  END IF;
END $$;

-- 4. integration.api_keys (Chaves da API Pública v1 com hash SHA-256, nunca plaintext)
CREATE TABLE IF NOT EXISTS integration.api_keys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE RESTRICT,
  name text NOT NULL,
  key_prefix text NOT NULL,
  key_hash text NOT NULL,
  scopes jsonb NOT NULL DEFAULT '[]'::jsonb,
  status text NOT NULL DEFAULT 'ACTIVE',
  expires_at timestamptz,
  last_used_at timestamptz,
  revoked_at timestamptz,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_integration_api_keys_tenant_id_id UNIQUE (tenant_id, id),
  CONSTRAINT uq_integration_api_keys_hash UNIQUE (key_hash),
  CONSTRAINT chk_integration_api_keys_status CHECK (status IN ('ACTIVE', 'REVOKED'))
);

ALTER TABLE integration.api_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE integration.api_keys FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'integration' AND tablename = 'api_keys' AND policyname = 'integration_api_keys_tenant_isolation'
  ) THEN
    CREATE POLICY integration_api_keys_tenant_isolation ON integration.api_keys
      USING (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid)
      WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid);
  END IF;
END $$;

-- 5. integration.webhook_subscriptions
CREATE TABLE IF NOT EXISTS integration.webhook_subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE RESTRICT,
  endpoint text NOT NULL,
  secret_reference text NOT NULL,
  status text NOT NULL DEFAULT 'ACTIVE',
  event_filters jsonb NOT NULL DEFAULT '[]'::jsonb,
  max_attempts integer NOT NULL DEFAULT 5,
  version bigint NOT NULL DEFAULT 1,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_integration_webhook_subs_tenant_id_id UNIQUE (tenant_id, id),
  CONSTRAINT chk_integration_webhook_subs_status CHECK (status IN ('ACTIVE', 'PAUSED', 'DISABLED')),
  CONSTRAINT chk_integration_webhook_subs_attempts CHECK (max_attempts >= 1 AND max_attempts <= 20)
);

ALTER TABLE integration.webhook_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE integration.webhook_subscriptions FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'integration' AND tablename = 'webhook_subscriptions' AND policyname = 'integration_webhook_subs_tenant_isolation'
  ) THEN
    CREATE POLICY integration_webhook_subs_tenant_isolation ON integration.webhook_subscriptions
      USING (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid)
      WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid);
  END IF;
END $$;

-- 6. integration.webhook_deliveries (Idempotente por (tenant_id, subscription_id, event_id))
CREATE TABLE IF NOT EXISTS integration.webhook_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE RESTRICT,
  subscription_id uuid NOT NULL,
  event_id uuid NOT NULL,
  event_type text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  signature_header text NOT NULL,
  status text NOT NULL DEFAULT 'PENDING',
  attempt_count integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz,
  last_http_status integer,
  last_error text,
  delivered_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_integration_webhook_deliv_tenant_id_id UNIQUE (tenant_id, id),
  CONSTRAINT uq_integration_webhook_deliv_sub_event UNIQUE (tenant_id, subscription_id, event_id),
  CONSTRAINT fk_integration_webhook_deliv_sub FOREIGN KEY (tenant_id, subscription_id)
    REFERENCES integration.webhook_subscriptions(tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT chk_integration_webhook_deliv_status CHECK (
    status IN ('PENDING', 'DELIVERED', 'RETRY_SCHEDULED', 'DEAD_LETTER')
  )
);

ALTER TABLE integration.webhook_deliveries ENABLE ROW LEVEL SECURITY;
ALTER TABLE integration.webhook_deliveries FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'integration' AND tablename = 'webhook_deliveries' AND policyname = 'integration_webhook_deliv_tenant_isolation'
  ) THEN
    CREATE POLICY integration_webhook_deliv_tenant_isolation ON integration.webhook_deliveries
      USING (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid)
      WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_integration_webhook_deliv_retry
  ON integration.webhook_deliveries (tenant_id, status, next_attempt_at);

-- 7. integration.notification_intents
CREATE TABLE IF NOT EXISTS integration.notification_intents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE RESTRICT,
  event_type text NOT NULL,
  priority text NOT NULL DEFAULT 'NORMAL',
  template_key text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_integration_notif_intents_tenant_id_id UNIQUE (tenant_id, id),
  CONSTRAINT chk_integration_notif_priority CHECK (priority IN ('LOW', 'NORMAL', 'HIGH', 'CRITICAL'))
);

ALTER TABLE integration.notification_intents ENABLE ROW LEVEL SECURITY;
ALTER TABLE integration.notification_intents FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'integration' AND tablename = 'notification_intents' AND policyname = 'integration_notif_intents_tenant_isolation'
  ) THEN
    CREATE POLICY integration_notif_intents_tenant_isolation ON integration.notification_intents
      USING (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid)
      WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid);
  END IF;
END $$;

-- 8. Seed de Permissões RBAC para Analytics, Exports, API Pública & Webhooks
INSERT INTO iam.permissions (code, resource, action, description)
VALUES
  ('reporting:read', 'reporting', 'read', 'Consultar projeções e KPIs operacionais/financeiros'),
  ('reporting:refresh', 'reporting', 'refresh', 'Atualizar projeções materializadas de reporting'),
  ('reporting:export', 'reporting', 'export', 'Gerar exportações CSV/JSON/PDF escopadas'),
  ('portability:export', 'portability', 'export', 'Gerar pacote completo de portabilidade de dados do tenant'),
  ('integrations:apikey:manage', 'integrations', 'apikey_manage', 'Criar e revogar chaves da API Pública v1'),
  ('integrations:webhook:manage', 'integrations', 'webhook_manage', 'Gerenciar assinaturas e entregas de webhooks de saída')
ON CONFLICT (code) DO NOTHING;
