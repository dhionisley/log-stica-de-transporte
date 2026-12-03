-- 1. fleet.vehicle_inspections (Inspeção periódica semanal por veículo)
CREATE TABLE IF NOT EXISTS fleet.vehicle_inspections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE RESTRICT,
  vehicle_id uuid NOT NULL,
  inspection_week text NOT NULL,
  driver_id uuid NOT NULL,
  odometer integer NOT NULL,
  status text NOT NULL DEFAULT 'UNDER_REVIEW',
  submitted_at timestamptz NOT NULL DEFAULT now(),
  reviewed_by uuid,
  reviewed_at timestamptz,
  review_notes text,
  version bigint NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_fleet_vehicle_inspections_tenant_id_id UNIQUE (tenant_id, id),
  CONSTRAINT uq_fleet_vehicle_inspections_week UNIQUE (tenant_id, vehicle_id, inspection_week),
  CONSTRAINT fk_fleet_vehicle_inspections_vehicle FOREIGN KEY (tenant_id, vehicle_id)
    REFERENCES fleet.vehicles(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_fleet_vehicle_inspections_driver FOREIGN KEY (tenant_id, driver_id)
    REFERENCES workforce.drivers(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT chk_fleet_vehicle_inspections_odometer CHECK (odometer >= 0),
  CONSTRAINT chk_fleet_vehicle_inspections_status CHECK (
    status IN ('DUE', 'UNDER_REVIEW', 'VALID', 'VALID_WITH_FINDINGS', 'FAILED_CRITICAL')
  )
);

ALTER TABLE fleet.vehicle_inspections ENABLE ROW LEVEL SECURITY;
ALTER TABLE fleet.vehicle_inspections FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'fleet' AND tablename = 'vehicle_inspections' AND policyname = 'fleet_vehicle_inspections_tenant_isolation'
  ) THEN
    CREATE POLICY fleet_vehicle_inspections_tenant_isolation ON fleet.vehicle_inspections
      USING (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid)
      WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid);
  END IF;
END $$;

-- 2. fleet.inspection_items (Itens individuais do checklist semanal)
CREATE TABLE IF NOT EXISTS fleet.inspection_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE RESTRICT,
  inspection_id uuid NOT NULL,
  item_code text NOT NULL,
  result text NOT NULL,
  severity text NOT NULL DEFAULT 'NONE',
  notes text,
  CONSTRAINT uq_fleet_inspection_items_tenant_id_id UNIQUE (tenant_id, id),
  CONSTRAINT fk_fleet_inspection_items_inspection FOREIGN KEY (tenant_id, inspection_id)
    REFERENCES fleet.vehicle_inspections(tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT chk_fleet_inspection_items_result CHECK (result IN ('OK', 'ISSUE', 'CRITICAL_FAILURE')),
  CONSTRAINT chk_fleet_inspection_items_severity CHECK (severity IN ('NONE', 'NON_CRITICAL', 'CRITICAL'))
);

ALTER TABLE fleet.inspection_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE fleet.inspection_items FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'fleet' AND tablename = 'inspection_items' AND policyname = 'fleet_inspection_items_tenant_isolation'
  ) THEN
    CREATE POLICY fleet_inspection_items_tenant_isolation ON fleet.inspection_items
      USING (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid)
      WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid);
  END IF;
END $$;

-- 3. fleet.inspection_evidence (Referências de evidências em object storage)
CREATE TABLE IF NOT EXISTS fleet.inspection_evidence (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE RESTRICT,
  inspection_id uuid NOT NULL,
  asset_ref text NOT NULL,
  mime_type text NOT NULL DEFAULT 'image/jpeg',
  caption text,
  uploaded_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_fleet_inspection_evidence_tenant_id_id UNIQUE (tenant_id, id),
  CONSTRAINT fk_fleet_inspection_evidence_inspection FOREIGN KEY (tenant_id, inspection_id)
    REFERENCES fleet.vehicle_inspections(tenant_id, id) ON DELETE CASCADE
);

ALTER TABLE fleet.inspection_evidence ENABLE ROW LEVEL SECURITY;
ALTER TABLE fleet.inspection_evidence FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'fleet' AND tablename = 'inspection_evidence' AND policyname = 'fleet_inspection_evidence_tenant_isolation'
  ) THEN
    CREATE POLICY fleet_inspection_evidence_tenant_isolation ON fleet.inspection_evidence
      USING (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid)
      WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid);
  END IF;
END $$;

-- 4. fleet.vehicle_handovers (Troca formal de turno/motorista do veículo)
CREATE TABLE IF NOT EXISTS fleet.vehicle_handovers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE RESTRICT,
  vehicle_id uuid NOT NULL,
  outgoing_driver_id uuid NOT NULL,
  incoming_driver_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'OPEN',
  opened_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  version bigint NOT NULL DEFAULT 1,
  CONSTRAINT uq_fleet_vehicle_handovers_tenant_id_id UNIQUE (tenant_id, id),
  CONSTRAINT fk_fleet_vehicle_handovers_vehicle FOREIGN KEY (tenant_id, vehicle_id)
    REFERENCES fleet.vehicles(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_fleet_vehicle_handovers_outgoing FOREIGN KEY (tenant_id, outgoing_driver_id)
    REFERENCES workforce.drivers(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_fleet_vehicle_handovers_incoming FOREIGN KEY (tenant_id, incoming_driver_id)
    REFERENCES workforce.drivers(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT chk_fleet_vehicle_handovers_diff_drivers CHECK (outgoing_driver_id <> incoming_driver_id),
  CONSTRAINT chk_fleet_vehicle_handovers_status CHECK (
    status IN ('OPEN', 'OUTGOING_RECORDED', 'BOTH_RECORDED', 'COMPLETED', 'COMPLETED_WITH_DIVERGENCE')
  )
);

ALTER TABLE fleet.vehicle_handovers ENABLE ROW LEVEL SECURITY;
ALTER TABLE fleet.vehicle_handovers FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'fleet' AND tablename = 'vehicle_handovers' AND policyname = 'fleet_vehicle_handovers_tenant_isolation'
  ) THEN
    CREATE POLICY fleet_vehicle_handovers_tenant_isolation ON fleet.vehicle_handovers
      USING (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid)
      WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid);
  END IF;
END $$;

-- 5. fleet.handover_records (Registros imutáveis OUTGOING / INCOMING)
CREATE TABLE IF NOT EXISTS fleet.handover_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE RESTRICT,
  handover_id uuid NOT NULL,
  record_type text NOT NULL,
  driver_id uuid NOT NULL,
  odometer integer NOT NULL,
  fuel_level integer NOT NULL,
  damages jsonb NOT NULL DEFAULT '[]'::jsonb,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_fleet_handover_records_tenant_id_id UNIQUE (tenant_id, id),
  CONSTRAINT uq_fleet_handover_records_type UNIQUE (tenant_id, handover_id, record_type),
  CONSTRAINT fk_fleet_handover_records_handover FOREIGN KEY (tenant_id, handover_id)
    REFERENCES fleet.vehicle_handovers(tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT fk_fleet_handover_records_driver FOREIGN KEY (tenant_id, driver_id)
    REFERENCES workforce.drivers(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT chk_fleet_handover_records_type CHECK (record_type IN ('OUTGOING', 'INCOMING')),
  CONSTRAINT chk_fleet_handover_records_odometer CHECK (odometer >= 0),
  CONSTRAINT chk_fleet_handover_records_fuel CHECK (fuel_level >= 0 AND fuel_level <= 100)
);

ALTER TABLE fleet.handover_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE fleet.handover_records FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'fleet' AND tablename = 'handover_records' AND policyname = 'fleet_handover_records_tenant_isolation'
  ) THEN
    CREATE POLICY fleet_handover_records_tenant_isolation ON fleet.handover_records
      USING (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid)
      WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid);
  END IF;
END $$;

-- 6. fleet.handover_divergences (Divergências append-only sem apagar registros originais)
CREATE TABLE IF NOT EXISTS fleet.handover_divergences (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id) ON DELETE RESTRICT,
  handover_id uuid NOT NULL,
  divergence_type text NOT NULL,
  description text NOT NULL,
  severity text NOT NULL DEFAULT 'MEDIUM',
  status text NOT NULL DEFAULT 'OPEN',
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_fleet_handover_divergences_tenant_id_id UNIQUE (tenant_id, id),
  CONSTRAINT fk_fleet_handover_divergences_handover FOREIGN KEY (tenant_id, handover_id)
    REFERENCES fleet.vehicle_handovers(tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT chk_fleet_handover_divergences_type CHECK (
    divergence_type IN ('ODOMETER_MISMATCH', 'FUEL_LEVEL_MISMATCH', 'NEW_DAMAGE_REPORTED')
  ),
  CONSTRAINT chk_fleet_handover_divergences_severity CHECK (severity IN ('LOW', 'MEDIUM', 'HIGH')),
  CONSTRAINT chk_fleet_handover_divergences_status CHECK (status IN ('OPEN', 'REVIEWED', 'RESOLVED'))
);

ALTER TABLE fleet.handover_divergences ENABLE ROW LEVEL SECURITY;
ALTER TABLE fleet.handover_divergences FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'fleet' AND tablename = 'handover_divergences' AND policyname = 'fleet_handover_divergences_tenant_isolation'
  ) THEN
    CREATE POLICY fleet_handover_divergences_tenant_isolation ON fleet.handover_divergences
      USING (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid)
      WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true),'')::uuid);
  END IF;
END $$;

-- 7. Seed RBAC para Fleet Operations (Inspeções & Handover)
INSERT INTO iam.permissions (code, resource, action, description)
VALUES
  ('fleet_ops:read', 'fleet_ops', 'read', 'Visualizar inspeções semanais e handovers de veículos'),
  ('fleet_ops:inspect', 'fleet_ops', 'inspect', 'Submeter inspeção semanal de veículo'),
  ('fleet_ops:handover', 'fleet_ops', 'handover', 'Abrir e registrar handover de saída e entrada de veículo'),
  ('fleet_ops:review', 'fleet_ops', 'review', 'Revisar inspeções e tratar divergências de handover')
ON CONFLICT (code) DO NOTHING;
