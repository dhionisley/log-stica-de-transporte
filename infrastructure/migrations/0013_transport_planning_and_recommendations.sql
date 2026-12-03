-- 1. transport.planning_snapshots (Snapshots imutáveis de entrada para otimização)
CREATE TABLE IF NOT EXISTS transport.planning_snapshots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE RESTRICT,
  input_hash text NOT NULL,
  input_payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_transport_planning_snapshots_tenant_id_id UNIQUE (tenant_id, id)
);

ALTER TABLE transport.planning_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE transport.planning_snapshots FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'transport' AND tablename = 'planning_snapshots' AND policyname = 'transport_planning_snapshots_tenant_isolation'
  ) THEN
    CREATE POLICY transport_planning_snapshots_tenant_isolation ON transport.planning_snapshots
      USING (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid)
      WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_transport_planning_snapshots_hash
  ON transport.planning_snapshots (tenant_id, input_hash);

-- 2. transport.route_plans (Planos de rota históricos com geometria PostGIS LineString)
CREATE TABLE IF NOT EXISTS transport.route_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE RESTRICT,
  trip_id uuid NOT NULL,
  provider text NOT NULL DEFAULT 'INTERNAL_DETERMINISTIC',
  provider_route_ref text,
  generated_at timestamptz NOT NULL DEFAULT now(),
  distance_meters integer,
  duration_seconds integer,
  geometry geometry(LineString, 4326),
  input_snapshot_id uuid,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'ACTIVE',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_transport_route_plans_tenant_id_id UNIQUE (tenant_id, id),
  CONSTRAINT fk_transport_route_plans_trip FOREIGN KEY (tenant_id, trip_id)
    REFERENCES transport.trips(tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT fk_transport_route_plans_snapshot FOREIGN KEY (tenant_id, input_snapshot_id)
    REFERENCES transport.planning_snapshots(tenant_id, id) ON DELETE SET NULL,
  CONSTRAINT chk_transport_route_plans_status CHECK (status IN ('ACTIVE', 'SUPERSEDED', 'ARCHIVED')),
  CONSTRAINT chk_transport_route_plans_metrics CHECK (
    (distance_meters IS NULL OR distance_meters >= 0) AND
    (duration_seconds IS NULL OR duration_seconds >= 0)
  )
);

ALTER TABLE transport.route_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE transport.route_plans FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'transport' AND tablename = 'route_plans' AND policyname = 'transport_route_plans_tenant_isolation'
  ) THEN
    CREATE POLICY transport_route_plans_tenant_isolation ON transport.route_plans
      USING (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid)
      WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_transport_route_plans_trip
  ON transport.route_plans (tenant_id, trip_id, status);

CREATE INDEX IF NOT EXISTS idx_transport_route_plans_geom
  ON transport.route_plans USING GIST (geometry);

-- Adiciona ponteiro para rota corrente em transport.trips (idempotente)
ALTER TABLE transport.trips
  ADD COLUMN IF NOT EXISTS route_plan_id uuid;

-- 3. transport.optimization_recommendations (Recomendações com aprovação human-in-the-loop)
CREATE TABLE IF NOT EXISTS transport.optimization_recommendations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE RESTRICT,
  planning_snapshot_id uuid NOT NULL,
  trip_id uuid,
  algorithm_name text NOT NULL,
  algorithm_version text NOT NULL,
  status text NOT NULL DEFAULT 'GENERATED',
  valid_until timestamptz,
  impact jsonb NOT NULL DEFAULT '{}'::jsonb,
  proposal jsonb NOT NULL DEFAULT '{}'::jsonb,
  explanation text,
  reviewed_by uuid,
  reviewed_at timestamptz,
  review_reason text,
  version bigint NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_transport_opt_recs_tenant_id_id UNIQUE (tenant_id, id),
  CONSTRAINT fk_transport_opt_recs_snapshot FOREIGN KEY (tenant_id, planning_snapshot_id)
    REFERENCES transport.planning_snapshots(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_transport_opt_recs_trip FOREIGN KEY (tenant_id, trip_id)
    REFERENCES transport.trips(tenant_id, id) ON DELETE SET NULL,
  CONSTRAINT chk_transport_opt_recs_status CHECK (
    status IN ('GENERATED', 'UNDER_REVIEW', 'APPROVED', 'REJECTED', 'EXPIRED', 'STALE', 'APPLIED', 'FAILED_APPLICATION')
  )
);

ALTER TABLE transport.optimization_recommendations ENABLE ROW LEVEL SECURITY;
ALTER TABLE transport.optimization_recommendations FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'transport' AND tablename = 'optimization_recommendations' AND policyname = 'transport_opt_recs_tenant_isolation'
  ) THEN
    CREATE POLICY transport_opt_recs_tenant_isolation ON transport.optimization_recommendations
      USING (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid)
      WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_transport_opt_recs_trip_status
  ON transport.optimization_recommendations (tenant_id, trip_id, status);

CREATE INDEX IF NOT EXISTS idx_transport_opt_recs_status_created
  ON transport.optimization_recommendations (tenant_id, status, created_at DESC);

-- 4. transport.recommendation_applications (Registro auditável de tentativas de aplicação)
CREATE TABLE IF NOT EXISTS transport.recommendation_applications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE RESTRICT,
  recommendation_id uuid NOT NULL,
  target_trip_id uuid,
  status text NOT NULL,
  attempted_at timestamptz NOT NULL DEFAULT now(),
  applied_by uuid,
  failure_reason text,
  CONSTRAINT uq_transport_rec_apps_tenant_id_id UNIQUE (tenant_id, id),
  CONSTRAINT fk_transport_rec_apps_rec FOREIGN KEY (tenant_id, recommendation_id)
    REFERENCES transport.optimization_recommendations(tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT fk_transport_rec_apps_trip FOREIGN KEY (tenant_id, target_trip_id)
    REFERENCES transport.trips(tenant_id, id) ON DELETE SET NULL,
  CONSTRAINT chk_transport_rec_apps_status CHECK (status IN ('SUCCEEDED', 'FAILED', 'STALE'))
);

ALTER TABLE transport.recommendation_applications ENABLE ROW LEVEL SECURITY;
ALTER TABLE transport.recommendation_applications FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'transport' AND tablename = 'recommendation_applications' AND policyname = 'transport_rec_apps_tenant_isolation'
  ) THEN
    CREATE POLICY transport_rec_apps_tenant_isolation ON transport.recommendation_applications
      USING (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid)
      WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_transport_rec_apps_rec
  ON transport.recommendation_applications (tenant_id, recommendation_id, attempted_at DESC);

-- 5. Seed de Permissões RBAC para Planning & Recommendations
INSERT INTO iam.permissions (code, resource, action, description)
VALUES
  ('planning:read', 'planning', 'read', 'Visualizar planos de rota, timelines, snapshots e recomendações'),
  ('planning:run', 'planning', 'run', 'Executar planejamento determinístico e gerar recomendações'),
  ('planning:review', 'planning', 'review', 'Revisar e rejeitar recomendações de otimização'),
  ('planning:apply', 'planning', 'apply', 'Aprovar e aplicar recomendações operacionais em viagens')
ON CONFLICT (code) DO NOTHING;
