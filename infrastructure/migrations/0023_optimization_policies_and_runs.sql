-- Milestone M10.1: Optimization Policies, Travel-Time Matrix Cache & Optimization Runs Provenance

-- 1. transport.optimization_policies (Políticas versionadas da função objetivo e estabilidade)
CREATE TABLE IF NOT EXISTS transport.optimization_policies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE RESTRICT,
  policy_name text NOT NULL DEFAULT 'DEFAULT',
  policy_version integer NOT NULL,
  is_active boolean NOT NULL DEFAULT false,
  weights jsonb NOT NULL,
  lexicographic_priorities jsonb NOT NULL,
  stability_penalties jsonb NOT NULL,
  default_time_budget_ms integer NOT NULL DEFAULT 5000,
  description text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_transport_opt_policies_tenant_id_id UNIQUE (tenant_id, id),
  CONSTRAINT uq_transport_opt_policies_tenant_name_version UNIQUE (tenant_id, policy_name, policy_version),
  CONSTRAINT chk_transport_opt_policies_version CHECK (policy_version >= 1),
  CONSTRAINT chk_transport_opt_policies_budget CHECK (default_time_budget_ms >= 100 AND default_time_budget_ms <= 300000)
);

ALTER TABLE transport.optimization_policies ENABLE ROW LEVEL SECURITY;
ALTER TABLE transport.optimization_policies FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'transport' AND tablename = 'optimization_policies' AND policyname = 'transport_opt_policies_tenant_isolation'
  ) THEN
    CREATE POLICY transport_opt_policies_tenant_isolation ON transport.optimization_policies
      USING (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid)
      WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid);
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_transport_opt_policies_active_per_name
  ON transport.optimization_policies (tenant_id, policy_name)
  WHERE is_active = true;

CREATE INDEX IF NOT EXISTS idx_transport_opt_policies_tenant_name
  ON transport.optimization_policies (tenant_id, policy_name, policy_version DESC);

-- 2. transport.travel_time_matrices (Cache auditável de matrizes origem x destino)
CREATE TABLE IF NOT EXISTS transport.travel_time_matrices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE RESTRICT,
  origin_dest_hash text NOT NULL,
  provider text NOT NULL,
  traffic_context text NOT NULL DEFAULT 'ESTIMATED_GEODESIC',
  point_count integer NOT NULL,
  entries jsonb NOT NULL DEFAULT '[]'::jsonb,
  generated_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_transport_travel_matrices_tenant_id_id UNIQUE (tenant_id, id),
  CONSTRAINT chk_transport_travel_matrices_point_count CHECK (point_count >= 1),
  CONSTRAINT chk_transport_travel_matrices_ttl CHECK (expires_at > generated_at)
);

ALTER TABLE transport.travel_time_matrices ENABLE ROW LEVEL SECURITY;
ALTER TABLE transport.travel_time_matrices FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'transport' AND tablename = 'travel_time_matrices' AND policyname = 'transport_travel_matrices_tenant_isolation'
  ) THEN
    CREATE POLICY transport_travel_matrices_tenant_isolation ON transport.travel_time_matrices
      USING (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid)
      WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_transport_travel_matrices_hash
  ON transport.travel_time_matrices (tenant_id, origin_dest_hash, generated_at DESC);

-- 3. transport.optimization_runs (Registro determinístico e reproduzível de cada execução)
CREATE TABLE IF NOT EXISTS transport.optimization_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE RESTRICT,
  planning_snapshot_id uuid NOT NULL,
  policy_id uuid,
  policy_version integer NOT NULL DEFAULT 1,
  mode text NOT NULL,
  algorithm_name text NOT NULL,
  algorithm_version text NOT NULL,
  seed integer NOT NULL DEFAULT 42,
  travel_time_matrix_id uuid,
  max_runtime_ms integer NOT NULL DEFAULT 5000,
  solve_duration_ms integer NOT NULL DEFAULT 0,
  status text NOT NULL,
  infeasibility_reasons jsonb NOT NULL DEFAULT '[]'::jsonb,
  data_quality jsonb NOT NULL DEFAULT '{}'::jsonb,
  summary jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_transport_opt_runs_tenant_id_id UNIQUE (tenant_id, id),
  CONSTRAINT fk_transport_opt_runs_snapshot FOREIGN KEY (tenant_id, planning_snapshot_id)
    REFERENCES transport.planning_snapshots(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_transport_opt_runs_policy FOREIGN KEY (tenant_id, policy_id)
    REFERENCES transport.optimization_policies(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_transport_opt_runs_matrix FOREIGN KEY (tenant_id, travel_time_matrix_id)
    REFERENCES transport.travel_time_matrices(tenant_id, id) ON DELETE SET NULL,
  CONSTRAINT chk_transport_opt_runs_mode CHECK (
    mode IN ('BATCH', 'INCREMENTAL', 'REPLANNING', 'CONTINGENCY')
  ),
  CONSTRAINT chk_transport_opt_runs_status CHECK (
    status IN ('FEASIBLE', 'INFEASIBLE', 'INFEASIBLE_WITHOUT_OVERRIDE', 'TIMEOUT_PARTIAL')
  ),
  CONSTRAINT chk_transport_opt_runs_metrics CHECK (
    max_runtime_ms >= 100 AND solve_duration_ms >= 0
  )
);

ALTER TABLE transport.optimization_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE transport.optimization_runs FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'transport' AND tablename = 'optimization_runs' AND policyname = 'transport_opt_runs_tenant_isolation'
  ) THEN
    CREATE POLICY transport_opt_runs_tenant_isolation ON transport.optimization_runs
      USING (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid)
      WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_transport_opt_runs_snapshot
  ON transport.optimization_runs (tenant_id, planning_snapshot_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_transport_opt_runs_mode_status
  ON transport.optimization_runs (tenant_id, mode, status, created_at DESC);

-- 4. Evolução não-destrutiva de transport.optimization_recommendations
ALTER TABLE transport.optimization_recommendations
  ADD COLUMN IF NOT EXISTS optimization_run_id uuid,
  ADD COLUMN IF NOT EXISTS policy_version integer,
  ADD COLUMN IF NOT EXISTS data_quality jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS confidence numeric(5,4);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'fk_transport_opt_recs_run'
  ) THEN
    ALTER TABLE transport.optimization_recommendations
      ADD CONSTRAINT fk_transport_opt_recs_run FOREIGN KEY (tenant_id, optimization_run_id)
      REFERENCES transport.optimization_runs(tenant_id, id) ON DELETE SET NULL;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_transport_opt_recs_run
  ON transport.optimization_recommendations (tenant_id, optimization_run_id)
  WHERE optimization_run_id IS NOT NULL;

-- 5. Seed de Permissões RBAC para Optimization Engine
INSERT INTO iam.permissions (code, resource, action, description)
VALUES
  ('optimization:policy:manage', 'optimization', 'policy_manage', 'Criar e ativar versões de políticas de otimização'),
  ('optimization:run', 'optimization', 'run', 'Executar runs de otimização, consultar matrizes e reproduzir execuções')
ON CONFLICT (code) DO NOTHING;
