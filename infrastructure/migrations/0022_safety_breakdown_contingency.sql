-- 1. safety.contingency_plans (Contingência de pane/quebra com aprovação humana)
CREATE TABLE IF NOT EXISTS safety.contingency_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE RESTRICT,
  trip_id uuid NOT NULL,
  occurrence_id uuid,
  broken_vehicle_id uuid NOT NULL,
  active_passenger_count integer NOT NULL DEFAULT 1,
  strategy text NOT NULL,
  recommended_allocations jsonb NOT NULL DEFAULT '[]'::jsonb,
  recommendation_reason text NOT NULL,
  status text NOT NULL DEFAULT 'RECOMMENDED',
  approved_by uuid,
  approved_at timestamptz,
  executed_at timestamptz,
  version bigint NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_safety_contingency_plans_tenant_id_id UNIQUE (tenant_id, id),
  CONSTRAINT fk_safety_contingency_trip FOREIGN KEY (tenant_id, trip_id)
    REFERENCES transport.trips(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_safety_contingency_vehicle FOREIGN KEY (tenant_id, broken_vehicle_id)
    REFERENCES fleet.vehicles(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT chk_safety_contingency_strategy CHECK (
    strategy IN ('REPLACE_VEHICLE', 'SPLIT_TRIP', 'MANUAL_INTERVENTION')
  ),
  CONSTRAINT chk_safety_contingency_status CHECK (
    status IN ('OPEN', 'RECOMMENDED', 'APPROVED', 'EXECUTED', 'CANCELLED')
  )
);

ALTER TABLE safety.contingency_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE safety.contingency_plans FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'safety' AND tablename = 'contingency_plans' AND policyname = 'safety_contingency_plans_tenant_isolation'
  ) THEN
    CREATE POLICY safety_contingency_plans_tenant_isolation ON safety.contingency_plans
      USING (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid)
      WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_safety_contingency_plans_trip
  ON safety.contingency_plans (tenant_id, trip_id, created_at DESC);

-- 2. Seed RBAC para Breakdown Contingency
INSERT INTO iam.permissions (code, resource, action, description)
VALUES
  ('safety:contingency:manage', 'safety', 'contingency_manage', 'Gerar recomendações, aprovar e executar planos de contingência de pane')
ON CONFLICT (code) DO NOTHING;
