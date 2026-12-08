-- Milestone M11.2: Billing Cycles, Pre-Invoices, Items, Disputes, Append-Only Adjustments & Partial Invoicing

CREATE SCHEMA IF NOT EXISTS billing;

-- 1. billing.billing_cycles
CREATE TABLE IF NOT EXISTS billing.billing_cycles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE RESTRICT,
  client_company_id uuid NOT NULL,
  contract_id uuid NOT NULL,
  period_start timestamptz NOT NULL,
  period_end timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'OPEN',
  generated_at timestamptz,
  version bigint NOT NULL DEFAULT 1,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_billing_cycles_tenant_id_id UNIQUE (tenant_id, id),
  CONSTRAINT uq_billing_cycles_contract_period UNIQUE (tenant_id, contract_id, period_start, period_end),
  CONSTRAINT fk_billing_cycles_client FOREIGN KEY (tenant_id, client_company_id)
    REFERENCES crm.client_companies(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_billing_cycles_contract FOREIGN KEY (tenant_id, contract_id)
    REFERENCES crm.contracts(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT chk_billing_cycles_period CHECK (period_end > period_start),
  CONSTRAINT chk_billing_cycles_status CHECK (
    status IN ('OPEN', 'CALCULATING', 'REVIEW', 'APPROVED', 'PARTIAL', 'CLOSED')
  )
);

ALTER TABLE billing.billing_cycles ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing.billing_cycles FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'billing' AND tablename = 'billing_cycles' AND policyname = 'billing_cycles_tenant_isolation'
  ) THEN
    CREATE POLICY billing_cycles_tenant_isolation ON billing.billing_cycles
      USING (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid)
      WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_billing_cycles_client_status
  ON billing.billing_cycles (tenant_id, client_company_id, status);

-- 2. billing.pre_invoices
CREATE TABLE IF NOT EXISTS billing.pre_invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE RESTRICT,
  billing_cycle_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'REVIEW',
  subtotal numeric(19,4) NOT NULL DEFAULT 0.0000,
  adjustments numeric(19,4) NOT NULL DEFAULT 0.0000,
  total numeric(19,4) NOT NULL DEFAULT 0.0000,
  currency_code text NOT NULL DEFAULT 'BRL',
  calculation_cutoff_at timestamptz NOT NULL DEFAULT now(),
  generated_at timestamptz NOT NULL DEFAULT now(),
  approved_by uuid,
  approved_at timestamptz,
  version bigint NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_billing_pre_invoices_tenant_id_id UNIQUE (tenant_id, id),
  CONSTRAINT uq_billing_pre_invoices_cycle UNIQUE (tenant_id, billing_cycle_id),
  CONSTRAINT fk_billing_pre_invoices_cycle FOREIGN KEY (tenant_id, billing_cycle_id)
    REFERENCES billing.billing_cycles(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT chk_billing_pre_invoices_status CHECK (
    status IN ('DRAFT', 'REVIEW', 'APPROVED', 'PARTIALLY_INVOICED', 'INVOICED', 'CLOSED')
  )
);

ALTER TABLE billing.pre_invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing.pre_invoices FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'billing' AND tablename = 'pre_invoices' AND policyname = 'billing_pre_invoices_tenant_isolation'
  ) THEN
    CREATE POLICY billing_pre_invoices_tenant_isolation ON billing.pre_invoices
      USING (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid)
      WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid);
  END IF;
END $$;

-- 3. billing.billing_items (Ledger explicável; idempotente por fato + regra)
CREATE TABLE IF NOT EXISTS billing.billing_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE RESTRICT,
  pre_invoice_id uuid NOT NULL,
  source_type text NOT NULL,
  source_id uuid NOT NULL,
  contract_version_id uuid NOT NULL,
  billing_rule_id uuid NOT NULL,
  description text NOT NULL,
  quantity numeric(19,4) NOT NULL,
  unit text NOT NULL,
  unit_price numeric(19,4),
  amount numeric(19,4) NOT NULL,
  currency_code text NOT NULL DEFAULT 'BRL',
  calculation_snapshot jsonb NOT NULL,
  status text NOT NULL DEFAULT 'CALCULATED',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_billing_items_tenant_id_id UNIQUE (tenant_id, id),
  CONSTRAINT uq_billing_items_idempotency UNIQUE (tenant_id, pre_invoice_id, source_type, source_id, billing_rule_id),
  CONSTRAINT fk_billing_items_pre_invoice FOREIGN KEY (tenant_id, pre_invoice_id)
    REFERENCES billing.pre_invoices(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_billing_items_contract_version FOREIGN KEY (tenant_id, contract_version_id)
    REFERENCES crm.contract_versions(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_billing_items_rule FOREIGN KEY (tenant_id, billing_rule_id)
    REFERENCES crm.billing_rules(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT chk_billing_items_status CHECK (
    status IN ('CALCULATED', 'APPROVED', 'DISPUTED', 'EXCLUDED', 'INVOICED')
  )
);

ALTER TABLE billing.billing_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing.billing_items FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'billing' AND tablename = 'billing_items' AND policyname = 'billing_items_tenant_isolation'
  ) THEN
    CREATE POLICY billing_items_tenant_isolation ON billing.billing_items
      USING (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid)
      WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_billing_items_pre_invoice_status
  ON billing.billing_items (tenant_id, pre_invoice_id, status);

-- 4. billing.billing_disputes
CREATE TABLE IF NOT EXISTS billing.billing_disputes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE RESTRICT,
  billing_item_id uuid NOT NULL,
  opened_by uuid,
  reason text NOT NULL,
  status text NOT NULL DEFAULT 'OPEN',
  opened_at timestamptz NOT NULL DEFAULT now(),
  resolved_by uuid,
  resolved_at timestamptz,
  resolution text,
  version bigint NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_billing_disputes_tenant_id_id UNIQUE (tenant_id, id),
  CONSTRAINT fk_billing_disputes_item FOREIGN KEY (tenant_id, billing_item_id)
    REFERENCES billing.billing_items(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT chk_billing_disputes_status CHECK (
    status IN ('OPEN', 'UNDER_REVIEW', 'ACCEPTED', 'REJECTED', 'RESOLVED')
  )
);

ALTER TABLE billing.billing_disputes ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing.billing_disputes FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'billing' AND tablename = 'billing_disputes' AND policyname = 'billing_disputes_tenant_isolation'
  ) THEN
    CREATE POLICY billing_disputes_tenant_isolation ON billing.billing_disputes
      USING (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid)
      WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_billing_disputes_item
  ON billing.billing_disputes (tenant_id, billing_item_id, status);

-- 5. billing.invoices
CREATE TABLE IF NOT EXISTS billing.invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE RESTRICT,
  client_company_id uuid NOT NULL,
  contract_id uuid NOT NULL,
  pre_invoice_id uuid NOT NULL,
  invoice_number text,
  status text NOT NULL DEFAULT 'DRAFT',
  issued_at timestamptz,
  due_at timestamptz,
  subtotal numeric(19,4) NOT NULL DEFAULT 0.0000,
  adjustments numeric(19,4) NOT NULL DEFAULT 0.0000,
  total numeric(19,4) NOT NULL DEFAULT 0.0000,
  currency_code text NOT NULL DEFAULT 'BRL',
  fiscal_provider text,
  fiscal_external_id text,
  version bigint NOT NULL DEFAULT 1,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_billing_invoices_tenant_id_id UNIQUE (tenant_id, id),
  CONSTRAINT fk_billing_invoices_client FOREIGN KEY (tenant_id, client_company_id)
    REFERENCES crm.client_companies(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_billing_invoices_contract FOREIGN KEY (tenant_id, contract_id)
    REFERENCES crm.contracts(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_billing_invoices_pre_invoice FOREIGN KEY (tenant_id, pre_invoice_id)
    REFERENCES billing.pre_invoices(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT chk_billing_invoices_status CHECK (
    status IN ('DRAFT', 'ISSUING', 'ISSUED', 'PARTIALLY_PAID', 'PAID', 'OVERDUE', 'CANCELLED')
  )
);

ALTER TABLE billing.invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing.invoices FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'billing' AND tablename = 'invoices' AND policyname = 'billing_invoices_tenant_isolation'
  ) THEN
    CREATE POLICY billing_invoices_tenant_isolation ON billing.invoices
      USING (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid)
      WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_billing_invoices_pre_invoice
  ON billing.invoices (tenant_id, pre_invoice_id, status);

-- 6. billing.invoice_items (Ligação imutável de BillingItems faturados; impede faturamento duplicado)
CREATE TABLE IF NOT EXISTS billing.invoice_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE RESTRICT,
  invoice_id uuid NOT NULL,
  billing_item_id uuid NOT NULL,
  amount numeric(19,4) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_billing_invoice_items_tenant_id_id UNIQUE (tenant_id, id),
  CONSTRAINT uq_billing_invoice_items_unique_item UNIQUE (tenant_id, billing_item_id),
  CONSTRAINT fk_billing_invoice_items_invoice FOREIGN KEY (tenant_id, invoice_id)
    REFERENCES billing.invoices(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_billing_invoice_items_item FOREIGN KEY (tenant_id, billing_item_id)
    REFERENCES billing.billing_items(tenant_id, id) ON DELETE RESTRICT
);

ALTER TABLE billing.invoice_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing.invoice_items FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'billing' AND tablename = 'invoice_items' AND policyname = 'billing_invoice_items_tenant_isolation'
  ) THEN
    CREATE POLICY billing_invoice_items_tenant_isolation ON billing.invoice_items
      USING (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid)
      WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid);
  END IF;
END $$;

-- 7. billing.financial_adjustments (Append-only; nunca sobrescreve BillingItem original)
CREATE TABLE IF NOT EXISTS billing.financial_adjustments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE RESTRICT,
  pre_invoice_id uuid,
  invoice_id uuid,
  billing_item_id uuid,
  adjustment_type text NOT NULL,
  amount numeric(19,4) NOT NULL,
  currency_code text NOT NULL DEFAULT 'BRL',
  reason text NOT NULL,
  authorized_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_billing_adjustments_tenant_id_id UNIQUE (tenant_id, id),
  CONSTRAINT fk_billing_adjustments_pre_invoice FOREIGN KEY (tenant_id, pre_invoice_id)
    REFERENCES billing.pre_invoices(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_billing_adjustments_invoice FOREIGN KEY (tenant_id, invoice_id)
    REFERENCES billing.invoices(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_billing_adjustments_item FOREIGN KEY (tenant_id, billing_item_id)
    REFERENCES billing.billing_items(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT chk_billing_adjustments_type CHECK (
    adjustment_type IN ('CREDIT_NOTE', 'DEBIT_NOTE', 'DISPUTE_CREDIT', 'DISPUTE_EXCLUSION', 'MANUAL_DISCOUNT')
  )
);

ALTER TABLE billing.financial_adjustments ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing.financial_adjustments FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'billing' AND tablename = 'financial_adjustments' AND policyname = 'billing_adjustments_tenant_isolation'
  ) THEN
    CREATE POLICY billing_adjustments_tenant_isolation ON billing.financial_adjustments
      USING (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid)
      WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_billing_adjustments_pre_invoice
  ON billing.financial_adjustments (tenant_id, pre_invoice_id, created_at ASC);

-- 8. Seed de Permissões RBAC para Faturamento
INSERT INTO iam.permissions (code, resource, action, description)
VALUES
  ('billing:read', 'billing', 'read', 'Visualizar ciclos, pré-faturas, itens, contestações e faturas'),
  ('billing:calculate', 'billing', 'calculate', 'Abrir ciclos e calcular pré-faturas a partir de fatos operacionais'),
  ('billing:dispute:open', 'billing', 'dispute_open', 'Abrir contestação sobre item de pré-fatura'),
  ('billing:dispute:resolve', 'billing', 'dispute_resolve', 'Analisar e resolver contestações de faturamento'),
  ('billing:invoice:issue', 'billing', 'invoice_issue', 'Gerar e emitir faturas totais ou parciais'),
  ('billing:adjustment:create', 'billing', 'adjustment_create', 'Registrar ajustes financeiros append-only')
ON CONFLICT (code) DO NOTHING;
