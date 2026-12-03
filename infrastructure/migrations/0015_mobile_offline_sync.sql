-- 1. integration.mobile_devices (Registro de dispositivos móveis por tenant)
CREATE TABLE IF NOT EXISTS integration.mobile_devices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE RESTRICT,
  user_id uuid,
  platform text NOT NULL,
  app_version text NOT NULL,
  device_public_id text NOT NULL,
  status text NOT NULL DEFAULT 'ACTIVE',
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_integration_mobile_devices_tenant_id_id UNIQUE (tenant_id, id),
  CONSTRAINT uq_integration_mobile_devices_tenant_public UNIQUE (tenant_id, device_public_id),
  CONSTRAINT chk_integration_mobile_devices_platform CHECK (platform IN ('ANDROID', 'IOS', 'WEB_PWA')),
  CONSTRAINT chk_integration_mobile_devices_status CHECK (status IN ('ACTIVE', 'REVOKED'))
);

ALTER TABLE integration.mobile_devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE integration.mobile_devices FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'integration' AND tablename = 'mobile_devices' AND policyname = 'integration_mobile_devices_tenant_isolation'
  ) THEN
    CREATE POLICY integration_mobile_devices_tenant_isolation ON integration.mobile_devices
      USING (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid)
      WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid);
  END IF;
END $$;

-- 2. integration.mobile_commands (Log idempotente de comandos offline com deduplicação por client_event_id)
CREATE TABLE IF NOT EXISTS integration.mobile_commands (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE RESTRICT,
  client_event_id uuid NOT NULL,
  device_id uuid,
  actor_id uuid,
  aggregate_type text NOT NULL,
  aggregate_id uuid NOT NULL,
  known_version bigint,
  device_recorded_at timestamptz NOT NULL,
  server_received_at timestamptz NOT NULL DEFAULT now(),
  command_type text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL,
  clock_anomaly boolean NOT NULL DEFAULT false,
  resolution jsonb NOT NULL DEFAULT '{}'::jsonb,
  CONSTRAINT uq_integration_mobile_commands_tenant_id_id UNIQUE (tenant_id, id),
  CONSTRAINT uq_integration_mobile_commands_dedup UNIQUE (tenant_id, client_event_id),
  CONSTRAINT chk_integration_mobile_commands_status CHECK (
    status IN ('APPLIED', 'ALREADY_APPLIED', 'ACCEPTED_LATE', 'CONFLICT', 'REJECTED')
  )
);

ALTER TABLE integration.mobile_commands ENABLE ROW LEVEL SECURITY;
ALTER TABLE integration.mobile_commands FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'integration' AND tablename = 'mobile_commands' AND policyname = 'integration_mobile_commands_tenant_isolation'
  ) THEN
    CREATE POLICY integration_mobile_commands_tenant_isolation ON integration.mobile_commands
      USING (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid)
      WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_integration_mobile_commands_aggregate
  ON integration.mobile_commands (tenant_id, aggregate_type, aggregate_id, server_received_at DESC);

-- 3. Seed RBAC para Mobile Offline Sync
INSERT INTO iam.permissions (code, resource, action, description)
VALUES
  ('mobile_sync:read', 'mobile_sync', 'read', 'Obter pacote operacional minimizado para operação offline'),
  ('mobile_sync:write', 'mobile_sync', 'write', 'Enviar lote de comandos offline e sincronizar estado operacional')
ON CONFLICT (code) DO NOTHING;
