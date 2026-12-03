-- 1. tracking.operational_alerts (Alertas semânticos operacionais do CCO)
CREATE TABLE IF NOT EXISTS tracking.operational_alerts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE RESTRICT,
  trip_id uuid,
  vehicle_id uuid,
  alert_type text NOT NULL,
  severity text NOT NULL,
  status text NOT NULL DEFAULT 'OPEN',
  detected_at timestamptz NOT NULL DEFAULT now(),
  acknowledged_at timestamptz,
  acknowledged_by uuid,
  resolved_at timestamptz,
  resolved_by uuid,
  resolution_note text,
  detector_version text DEFAULT 'v1',
  evidence jsonb NOT NULL DEFAULT '{}'::jsonb,
  version bigint NOT NULL DEFAULT 1,
  CONSTRAINT uq_tracking_operational_alerts_tenant_id_id UNIQUE (tenant_id, id),
  CONSTRAINT chk_tracking_operational_alerts_type CHECK (
    alert_type IN ('ROUTE_DELAY', 'NO_SHOW', 'UNEXPECTED_STOP', 'SIGNAL_LOST', 'BOARDING_CONTESTED', 'GEOFENCE_EXIT')
  ),
  CONSTRAINT chk_tracking_operational_alerts_severity CHECK (
    severity IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')
  ),
  CONSTRAINT chk_tracking_operational_alerts_status CHECK (
    status IN ('OPEN', 'ACKNOWLEDGED', 'RESOLVED')
  )
);

ALTER TABLE tracking.operational_alerts ENABLE ROW LEVEL SECURITY;
ALTER TABLE tracking.operational_alerts FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'tracking' AND tablename = 'operational_alerts' AND policyname = 'tracking_operational_alerts_tenant_isolation'
  ) THEN
    CREATE POLICY tracking_operational_alerts_tenant_isolation ON tracking.operational_alerts
      USING (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid)
      WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_tracking_operational_alerts_status
  ON tracking.operational_alerts (tenant_id, status, detected_at DESC);

-- 2. tracking.retention_policies (Política de retenção/expurgo LGPD de posições históricas por tenant)
CREATE TABLE IF NOT EXISTS tracking.retention_policies (
  tenant_id uuid PRIMARY KEY REFERENCES platform.tenants(id) ON DELETE RESTRICT,
  position_retention_days integer NOT NULL DEFAULT 90,
  last_purged_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_tracking_retention_days CHECK (position_retention_days >= 1 AND position_retention_days <= 3650)
);

ALTER TABLE tracking.retention_policies ENABLE ROW LEVEL SECURITY;
ALTER TABLE tracking.retention_policies FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'tracking' AND tablename = 'retention_policies' AND policyname = 'tracking_retention_policies_tenant_isolation'
  ) THEN
    CREATE POLICY tracking_retention_policies_tenant_isolation ON tracking.retention_policies
      USING (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid)
      WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid);
  END IF;
END $$;

-- 3. Seed RBAC para Operations Center & Realtime Gateway
INSERT INTO iam.permissions (code, resource, action, description)
VALUES
  ('ops:read', 'ops', 'read', 'Visualizar painel CCO, mapa da frota ativa, viagens e contexto operacional'),
  ('ops:alerts:write', 'ops', 'alerts_write', 'Abrir, reconhecer e resolver alertas operacionais semânticos'),
  ('ops:realtime:subscribe', 'ops', 'realtime_subscribe', 'Autorizar subscrições em canais realtime conforme escopo do papel'),
  ('ops:retention:admin', 'ops', 'retention_admin', 'Configurar retenção LGPD e executar expurgo de posições históricas')
ON CONFLICT (code) DO NOTHING;
