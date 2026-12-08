-- Milestone M12: Fiscal Documents (schema fiscal), Charges, Payments, Allocations, Reconciliations & Signed Webhooks

CREATE SCHEMA IF NOT EXISTS fiscal;

-- 1. fiscal.fiscal_documents
CREATE TABLE IF NOT EXISTS fiscal.fiscal_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE RESTRICT,
  invoice_id uuid NOT NULL,
  provider text NOT NULL,
  idempotency_key text NOT NULL,
  external_reference text NOT NULL,
  document_number text,
  status text NOT NULL DEFAULT 'PENDING_ISSUANCE',
  payload_metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  last_error text,
  issued_at timestamptz,
  cancelled_at timestamptz,
  version bigint NOT NULL DEFAULT 1,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_fiscal_documents_tenant_id_id UNIQUE (tenant_id, id),
  CONSTRAINT uq_fiscal_documents_idempotency UNIQUE (tenant_id, idempotency_key),
  CONSTRAINT fk_fiscal_documents_invoice FOREIGN KEY (tenant_id, invoice_id)
    REFERENCES billing.invoices(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT chk_fiscal_documents_status CHECK (
    status IN ('PENDING_ISSUANCE', 'ISSUING', 'AUTHORIZED', 'TIMEOUT_UNKNOWN', 'CANCELLED', 'REJECTED')
  )
);

ALTER TABLE fiscal.fiscal_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE fiscal.fiscal_documents FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'fiscal' AND tablename = 'fiscal_documents' AND policyname = 'fiscal_documents_tenant_isolation'
  ) THEN
    CREATE POLICY fiscal_documents_tenant_isolation ON fiscal.fiscal_documents
      USING (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid)
      WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid);
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_fiscal_documents_active_invoice
  ON fiscal.fiscal_documents (tenant_id, invoice_id)
  WHERE status NOT IN ('CANCELLED', 'REJECTED');

-- 2. billing.charges (PIX, Boleto, futuros métodos)
CREATE TABLE IF NOT EXISTS billing.charges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE RESTRICT,
  invoice_id uuid NOT NULL,
  provider text NOT NULL,
  provider_charge_id text,
  method text NOT NULL,
  status text NOT NULL DEFAULT 'ACTIVE',
  amount numeric(19,4) NOT NULL,
  currency_code text NOT NULL DEFAULT 'BRL',
  payment_reference text,
  expires_at timestamptz,
  paid_at timestamptz,
  version bigint NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_billing_charges_tenant_id_id UNIQUE (tenant_id, id),
  CONSTRAINT fk_billing_charges_invoice FOREIGN KEY (tenant_id, invoice_id)
    REFERENCES billing.invoices(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT chk_billing_charges_method CHECK (method IN ('PIX', 'BOLETO')),
  CONSTRAINT chk_billing_charges_status CHECK (
    status IN ('PENDING', 'ACTIVE', 'PARTIALLY_PAID', 'PAID', 'EXPIRED', 'CANCELLED')
  ),
  CONSTRAINT chk_billing_charges_amount CHECK (amount > 0)
);

ALTER TABLE billing.charges ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing.charges FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'billing' AND tablename = 'charges' AND policyname = 'billing_charges_tenant_isolation'
  ) THEN
    CREATE POLICY billing_charges_tenant_isolation ON billing.charges
      USING (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid)
      WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid);
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_billing_charges_provider_ref
  ON billing.charges (tenant_id, provider, provider_charge_id)
  WHERE provider_charge_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_billing_charges_invoice
  ON billing.charges (tenant_id, invoice_id, status);

-- 3. billing.payments (Recebimentos normalizados e idempotentes por provider_transaction_id)
CREATE TABLE IF NOT EXISTS billing.payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE RESTRICT,
  provider text NOT NULL,
  provider_transaction_id text NOT NULL,
  amount numeric(19,4) NOT NULL,
  currency_code text NOT NULL DEFAULT 'BRL',
  received_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'RECEIVED',
  raw_reference text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_billing_payments_tenant_id_id UNIQUE (tenant_id, id),
  CONSTRAINT uq_billing_payments_provider_tx UNIQUE (tenant_id, provider, provider_transaction_id),
  CONSTRAINT chk_billing_payments_status CHECK (
    status IN ('RECEIVED', 'RECONCILED', 'PARTIALLY_ALLOCATED', 'UNMATCHED', 'OVERPAID')
  ),
  CONSTRAINT chk_billing_payments_amount CHECK (amount > 0)
);

ALTER TABLE billing.payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing.payments FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'billing' AND tablename = 'payments' AND policyname = 'billing_payments_tenant_isolation'
  ) THEN
    CREATE POLICY billing_payments_tenant_isolation ON billing.payments
      USING (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid)
      WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid);
  END IF;
END $$;

-- 4. billing.payment_allocations (1:N com suporte a pagamento parcial)
CREATE TABLE IF NOT EXISTS billing.payment_allocations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE RESTRICT,
  payment_id uuid NOT NULL,
  charge_id uuid NOT NULL,
  invoice_id uuid NOT NULL,
  allocated_amount numeric(19,4) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_billing_payment_allocs_tenant_id_id UNIQUE (tenant_id, id),
  CONSTRAINT fk_billing_payment_allocs_payment FOREIGN KEY (tenant_id, payment_id)
    REFERENCES billing.payments(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_billing_payment_allocs_charge FOREIGN KEY (tenant_id, charge_id)
    REFERENCES billing.charges(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_billing_payment_allocs_invoice FOREIGN KEY (tenant_id, invoice_id)
    REFERENCES billing.invoices(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT chk_billing_payment_allocs_amount CHECK (allocated_amount > 0)
);

ALTER TABLE billing.payment_allocations ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing.payment_allocations FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'billing' AND tablename = 'payment_allocations' AND policyname = 'billing_payment_allocs_tenant_isolation'
  ) THEN
    CREATE POLICY billing_payment_allocs_tenant_isolation ON billing.payment_allocations
      USING (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid)
      WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_billing_payment_allocs_invoice
  ON billing.payment_allocations (tenant_id, invoice_id);

CREATE INDEX IF NOT EXISTS idx_billing_payment_allocs_payment
  ON billing.payment_allocations (tenant_id, payment_id);

-- 5. billing.reconciliations (AUTO e MANUAL auditada)
CREATE TABLE IF NOT EXISTS billing.reconciliations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE RESTRICT,
  payment_id uuid NOT NULL,
  charge_id uuid,
  invoice_id uuid,
  status text NOT NULL,
  method text NOT NULL,
  reconciled_by uuid,
  reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_billing_reconciliations_tenant_id_id UNIQUE (tenant_id, id),
  CONSTRAINT fk_billing_reconciliations_payment FOREIGN KEY (tenant_id, payment_id)
    REFERENCES billing.payments(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_billing_reconciliations_charge FOREIGN KEY (tenant_id, charge_id)
    REFERENCES billing.charges(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_billing_reconciliations_invoice FOREIGN KEY (tenant_id, invoice_id)
    REFERENCES billing.invoices(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT chk_billing_reconciliations_status CHECK (
    status IN ('MATCHED', 'PARTIAL', 'OVERPAYMENT_REVIEW', 'UNMATCHED')
  ),
  CONSTRAINT chk_billing_reconciliations_method CHECK (method IN ('AUTO', 'MANUAL'))
);

ALTER TABLE billing.reconciliations ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing.reconciliations FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'billing' AND tablename = 'reconciliations' AND policyname = 'billing_reconciliations_tenant_isolation'
  ) THEN
    CREATE POLICY billing_reconciliations_tenant_isolation ON billing.reconciliations
      USING (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid)
      WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid);
  END IF;
END $$;

-- 6. billing.provider_webhook_receipts (Deduplicação idempotente de webhooks assinados)
CREATE TABLE IF NOT EXISTS billing.provider_webhook_receipts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE RESTRICT,
  provider text NOT NULL,
  provider_event_id text NOT NULL,
  event_type text NOT NULL,
  signature_verified boolean NOT NULL DEFAULT false,
  payload_hash text NOT NULL,
  processed_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_billing_webhook_receipts_tenant_id_id UNIQUE (tenant_id, id),
  CONSTRAINT uq_billing_webhook_receipts_dedup UNIQUE (tenant_id, provider, provider_event_id)
);

ALTER TABLE billing.provider_webhook_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing.provider_webhook_receipts FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'billing' AND tablename = 'provider_webhook_receipts' AND policyname = 'billing_webhook_receipts_tenant_isolation'
  ) THEN
    CREATE POLICY billing_webhook_receipts_tenant_isolation ON billing.provider_webhook_receipts
      USING (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid)
      WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid);
  END IF;
END $$;

-- 7. Seed de Permissões RBAC para Fiscal & Pagamentos
INSERT INTO iam.permissions (code, resource, action, description)
VALUES
  ('fiscal:issue', 'fiscal', 'issue', 'Emitir documentos fiscais NFS-e via provider adapter'),
  ('fiscal:cancel', 'fiscal', 'cancel', 'Cancelar documentos fiscais emitidos'),
  ('payments:charge:create', 'payments', 'charge_create', 'Gerar cobranças PIX e boleto para faturas'),
  ('payments:reconcile:manual', 'payments', 'reconcile_manual', 'Executar conciliação financeira manual auditada'),
  ('payments:webhook:receive', 'payments', 'webhook_receive', 'Receber e normalizar webhooks assinados de provedores de pagamento')
ON CONFLICT (code) DO NOTHING;
