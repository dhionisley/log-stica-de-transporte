-- 1. fleet.refuelings (Abastecimentos com precisão decimal e guarda de anomalia de odômetro)
CREATE TABLE IF NOT EXISTS fleet.refuelings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE RESTRICT,
  vehicle_id uuid NOT NULL,
  driver_id uuid NOT NULL,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  liters numeric(12, 3) NOT NULL,
  total_amount numeric(19, 4) NOT NULL,
  currency_code text NOT NULL DEFAULT 'BRL',
  odometer integer NOT NULL,
  odometer_anomaly boolean NOT NULL DEFAULT false,
  supplier_name text,
  location geography(Point, 4326),
  status text NOT NULL DEFAULT 'PENDING_REVIEW',
  reviewed_by uuid,
  reviewed_at timestamptz,
  version bigint NOT NULL DEFAULT 1,
  CONSTRAINT uq_fleet_refuelings_tenant_id_id UNIQUE (tenant_id, id),
  CONSTRAINT fk_fleet_refuelings_vehicle FOREIGN KEY (tenant_id, vehicle_id)
    REFERENCES fleet.vehicles(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_fleet_refuelings_driver FOREIGN KEY (tenant_id, driver_id)
    REFERENCES workforce.drivers(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT chk_fleet_refuelings_liters CHECK (liters > 0),
  CONSTRAINT chk_fleet_refuelings_amount CHECK (total_amount >= 0),
  CONSTRAINT chk_fleet_refuelings_odometer CHECK (odometer >= 0),
  CONSTRAINT chk_fleet_refuelings_status CHECK (status IN ('PENDING_REVIEW', 'APPROVED', 'FLAGGED', 'REJECTED'))
);

ALTER TABLE fleet.refuelings ENABLE ROW LEVEL SECURITY;
ALTER TABLE fleet.refuelings FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'fleet' AND tablename = 'refuelings' AND policyname = 'fleet_refuelings_tenant_isolation'
  ) THEN
    CREATE POLICY fleet_refuelings_tenant_isolation ON fleet.refuelings
      USING (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid)
      WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_fleet_refuelings_vehicle_time
  ON fleet.refuelings (tenant_id, vehicle_id, occurred_at DESC);

-- 2. fleet.maintenance_plans (Planos preventivos por quilometragem e/ou dias)
CREATE TABLE IF NOT EXISTS fleet.maintenance_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE RESTRICT,
  vehicle_id uuid,
  vehicle_category text,
  name text NOT NULL,
  mileage_interval integer,
  time_interval_days integer,
  warning_thresholds jsonb NOT NULL DEFAULT '{}'::jsonb,
  critical_threshold jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'ACTIVE',
  version bigint NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_fleet_maintenance_plans_tenant_id_id UNIQUE (tenant_id, id),
  CONSTRAINT fk_fleet_maintenance_plans_vehicle FOREIGN KEY (tenant_id, vehicle_id)
    REFERENCES fleet.vehicles(tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT chk_fleet_maintenance_plans_status CHECK (status IN ('ACTIVE', 'INACTIVE'))
);

ALTER TABLE fleet.maintenance_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE fleet.maintenance_plans FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'fleet' AND tablename = 'maintenance_plans' AND policyname = 'fleet_maintenance_plans_tenant_isolation'
  ) THEN
    CREATE POLICY fleet_maintenance_plans_tenant_isolation ON fleet.maintenance_plans
      USING (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid)
      WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid);
  END IF;
END $$;

-- 3. fleet.maintenance_events (Eventos de manutenção preventiva/corretiva e custos)
CREATE TABLE IF NOT EXISTS fleet.maintenance_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE RESTRICT,
  vehicle_id uuid NOT NULL,
  maintenance_plan_id uuid,
  event_type text NOT NULL,
  scheduled_at timestamptz,
  performed_at timestamptz,
  odometer integer,
  status text NOT NULL DEFAULT 'SCHEDULED',
  cost_amount numeric(19, 4) NOT NULL DEFAULT 0,
  currency_code text NOT NULL DEFAULT 'BRL',
  notes text,
  version bigint NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_fleet_maintenance_events_tenant_id_id UNIQUE (tenant_id, id),
  CONSTRAINT fk_fleet_maintenance_events_vehicle FOREIGN KEY (tenant_id, vehicle_id)
    REFERENCES fleet.vehicles(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_fleet_maintenance_events_plan FOREIGN KEY (tenant_id, maintenance_plan_id)
    REFERENCES fleet.maintenance_plans(tenant_id, id) ON DELETE SET NULL,
  CONSTRAINT chk_fleet_maintenance_events_type CHECK (event_type IN ('PREVENTIVE', 'CORRECTIVE')),
  CONSTRAINT chk_fleet_maintenance_events_status CHECK (status IN ('SCHEDULED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED')),
  CONSTRAINT chk_fleet_maintenance_events_cost CHECK (cost_amount >= 0)
);

ALTER TABLE fleet.maintenance_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE fleet.maintenance_events FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'fleet' AND tablename = 'maintenance_events' AND policyname = 'fleet_maintenance_events_tenant_isolation'
  ) THEN
    CREATE POLICY fleet_maintenance_events_tenant_isolation ON fleet.maintenance_events
      USING (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid)
      WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid);
  END IF;
END $$;

-- 4. fleet.document_alert_policies (Políticas de alerta e auto-block de vencimento documental)
CREATE TABLE IF NOT EXISTS fleet.document_alert_policies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE RESTRICT,
  document_scope text NOT NULL,
  document_type text NOT NULL,
  days_before integer[] NOT NULL DEFAULT ARRAY[30, 15, 7],
  auto_block_on_expiry boolean NOT NULL DEFAULT true,
  version bigint NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_fleet_doc_alert_policies_scope_type UNIQUE (tenant_id, document_scope, document_type),
  CONSTRAINT chk_fleet_doc_alert_policies_scope CHECK (document_scope IN ('VEHICLE', 'DRIVER'))
);

ALTER TABLE fleet.document_alert_policies ENABLE ROW LEVEL SECURITY;
ALTER TABLE fleet.document_alert_policies FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'fleet' AND tablename = 'document_alert_policies' AND policyname = 'fleet_document_alert_policies_tenant_isolation'
  ) THEN
    CREATE POLICY fleet_document_alert_policies_tenant_isolation ON fleet.document_alert_policies
      USING (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid)
      WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid);
  END IF;
END $$;

-- 5. Seed RBAC para Refueling, Maintenance & Compliance
INSERT INTO iam.permissions (code, resource, action, description)
VALUES
  ('fleet_ops:refuel', 'fleet_ops', 'refuel', 'Registrar e revisar abastecimentos da frota'),
  ('fleet_ops:maintenance', 'fleet_ops', 'maintenance', 'Gerenciar planos, eventos de manutenção e projeções de custo'),
  ('fleet_ops:compliance', 'fleet_ops', 'compliance', 'Configurar políticas de vencimento documental e avaliar elegibilidade/bloqueios')
ON CONFLICT (code) DO NOTHING;
