import { Inject, Injectable } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { POSTGRES_POOL } from '../../../common/database/database.module';
import type {
  DocumentAlertPolicyRecord,
  IFleetLifecycleRepository,
  MaintenanceEventRecord,
  MaintenancePlanRecord,
  RefuelingRecord,
  VehicleDocumentRow,
} from '../domain/fleet-lifecycle.repository';

@Injectable()
export class PostgresFleetLifecycleRepository implements IFleetLifecycleRepository {
  constructor(
    @Inject(POSTGRES_POOL)
    private readonly pool: Pool,
  ) {}

  private getRunner(client?: PoolClient): Pool | PoolClient {
    return client ?? this.pool;
  }

  async getVehicleOdometer(vehicleId: string, client?: PoolClient): Promise<number | null> {
    const runner = this.getRunner(client);
    const res = await runner.query<{ odometer_km: number }>(
      `SELECT odometer_km FROM fleet.vehicles WHERE id = $1`,
      [vehicleId],
    );
    if (res.rows.length === 0) return null;
    return Number(res.rows[0].odometer_km);
  }

  async updateVehicleOdometer(vehicleId: string, odometer: number, client?: PoolClient): Promise<void> {
    const runner = this.getRunner(client);
    await runner.query(
      `UPDATE fleet.vehicles SET odometer_km = GREATEST(odometer_km, $1), updated_at = now() WHERE id = $2`,
      [odometer, vehicleId],
    );
  }

  async setVehicleOperationalStatus(
    vehicleId: string,
    status: 'AVAILABLE' | 'IN_MAINTENANCE' | 'OUT_OF_SERVICE',
    client?: PoolClient,
  ): Promise<void> {
    const runner = this.getRunner(client);
    await runner.query(
      `UPDATE fleet.vehicles SET operational_status = $1, version = version + 1, updated_at = now() WHERE id = $2`,
      [status, vehicleId],
    );
  }

  async insertRefueling(
    record: RefuelingRecord,
    lat?: number,
    lng?: number,
    client?: PoolClient,
  ): Promise<void> {
    const runner = this.getRunner(client);
    await runner.query(
      `INSERT INTO fleet.refuelings (
         id, tenant_id, vehicle_id, driver_id, occurred_at, liters, total_amount,
         currency_code, odometer, odometer_anomaly, supplier_name, location, status, version
       ) VALUES (
         $1, $2, $3, $4, $5, $6, $7,
         $8, $9, $10, $11,
         CASE WHEN $12::double precision IS NOT NULL AND $13::double precision IS NOT NULL
           THEN ST_SetSRID(ST_MakePoint($12::double precision, $13::double precision), 4326)::geography
           ELSE NULL END,
         $14, $15
       )`,
      [
        record.id,
        record.tenantId,
        record.vehicleId,
        record.driverId,
        record.occurredAt,
        record.liters,
        record.totalAmount,
        record.currencyCode,
        record.odometer,
        record.odometerAnomaly,
        record.supplierName ?? null,
        lng ?? null,
        lat ?? null,
        record.status,
        record.version,
      ],
    );
  }

  async listRefuelingsByVehicle(vehicleId: string, client?: PoolClient): Promise<RefuelingRecord[]> {
    const runner = this.getRunner(client);
    const res = await runner.query<{
      id: string;
      tenant_id: string;
      vehicle_id: string;
      driver_id: string;
      occurred_at: Date;
      liters: string;
      total_amount: string;
      currency_code: string;
      odometer: number;
      odometer_anomaly: boolean;
      supplier_name: string | null;
      status: 'PENDING_REVIEW' | 'APPROVED' | 'FLAGGED' | 'REJECTED';
      reviewed_by: string | null;
      reviewed_at: Date | null;
      version: string | number;
    }>(
      `SELECT id, tenant_id, vehicle_id, driver_id, occurred_at, liters, total_amount,
              currency_code, odometer, odometer_anomaly, supplier_name, status,
              reviewed_by, reviewed_at, version
       FROM fleet.refuelings
       WHERE vehicle_id = $1
       ORDER BY occurred_at DESC`,
      [vehicleId],
    );

    return res.rows.map((r) => ({
      id: r.id,
      tenantId: r.tenant_id,
      vehicleId: r.vehicle_id,
      driverId: r.driver_id,
      occurredAt: new Date(r.occurred_at),
      liters: String(r.liters),
      totalAmount: String(r.total_amount),
      currencyCode: r.currency_code,
      odometer: Number(r.odometer),
      odometerAnomaly: Boolean(r.odometer_anomaly),
      supplierName: r.supplier_name ?? undefined,
      status: r.status,
      reviewedBy: r.reviewed_by ?? undefined,
      reviewedAt: r.reviewed_at ? new Date(r.reviewed_at) : undefined,
      version: Number(r.version),
    }));
  }

  async reviewRefueling(
    refuelingId: string,
    status: 'APPROVED' | 'FLAGGED' | 'REJECTED',
    reviewerId: string | null,
    now: Date,
    client?: PoolClient,
  ): Promise<RefuelingRecord | null> {
    const runner = this.getRunner(client);
    const res = await runner.query<{
      id: string;
      tenant_id: string;
      vehicle_id: string;
      driver_id: string;
      occurred_at: Date;
      liters: string;
      total_amount: string;
      currency_code: string;
      odometer: number;
      odometer_anomaly: boolean;
      supplier_name: string | null;
      status: 'PENDING_REVIEW' | 'APPROVED' | 'FLAGGED' | 'REJECTED';
      reviewed_by: string | null;
      reviewed_at: Date | null;
      version: string | number;
    }>(
      `UPDATE fleet.refuelings SET
         status = $1,
         reviewed_by = $2,
         reviewed_at = $3,
         version = version + 1
       WHERE id = $4
       RETURNING id, tenant_id, vehicle_id, driver_id, occurred_at, liters, total_amount,
                 currency_code, odometer, odometer_anomaly, supplier_name, status,
                 reviewed_by, reviewed_at, version`,
      [status, reviewerId, now, refuelingId],
    );
    if (res.rows.length === 0) return null;
    const r = res.rows[0];
    return {
      id: r.id,
      tenantId: r.tenant_id,
      vehicleId: r.vehicle_id,
      driverId: r.driver_id,
      occurredAt: new Date(r.occurred_at),
      liters: String(r.liters),
      totalAmount: String(r.total_amount),
      currencyCode: r.currency_code,
      odometer: Number(r.odometer),
      odometerAnomaly: Boolean(r.odometer_anomaly),
      supplierName: r.supplier_name ?? undefined,
      status: r.status,
      reviewedBy: r.reviewed_by ?? undefined,
      reviewedAt: r.reviewed_at ? new Date(r.reviewed_at) : undefined,
      version: Number(r.version),
    };
  }

  async insertMaintenancePlan(plan: MaintenancePlanRecord, client?: PoolClient): Promise<void> {
    const runner = this.getRunner(client);
    await runner.query(
      `INSERT INTO fleet.maintenance_plans (
         id, tenant_id, vehicle_id, vehicle_category, name, mileage_interval,
         time_interval_days, warning_thresholds, critical_threshold, status, version
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9::jsonb, $10, $11)`,
      [
        plan.id,
        plan.tenantId,
        plan.vehicleId ?? null,
        plan.vehicleCategory ?? null,
        plan.name,
        plan.mileageInterval ?? null,
        plan.timeIntervalDays ?? null,
        JSON.stringify(plan.warningThresholds),
        JSON.stringify(plan.criticalThreshold),
        plan.status,
        plan.version,
      ],
    );
  }

  async listMaintenancePlans(vehicleId: string, client?: PoolClient): Promise<MaintenancePlanRecord[]> {
    const runner = this.getRunner(client);
    const res = await runner.query<{
      id: string;
      tenant_id: string;
      vehicle_id: string | null;
      vehicle_category: string | null;
      name: string;
      mileage_interval: number | null;
      time_interval_days: number | null;
      warning_thresholds: Record<string, unknown>;
      critical_threshold: Record<string, unknown>;
      status: 'ACTIVE' | 'INACTIVE';
      version: string | number;
    }>(
      `SELECT id, tenant_id, vehicle_id, vehicle_category, name, mileage_interval,
              time_interval_days, warning_thresholds, critical_threshold, status, version
       FROM fleet.maintenance_plans
       WHERE vehicle_id = $1
       ORDER BY created_at DESC`,
      [vehicleId],
    );

    return res.rows.map((r) => ({
      id: r.id,
      tenantId: r.tenant_id,
      vehicleId: r.vehicle_id ?? undefined,
      vehicleCategory: r.vehicle_category ?? undefined,
      name: r.name,
      mileageInterval: r.mileage_interval !== null ? Number(r.mileage_interval) : undefined,
      timeIntervalDays: r.time_interval_days !== null ? Number(r.time_interval_days) : undefined,
      warningThresholds: r.warning_thresholds ?? {},
      criticalThreshold: r.critical_threshold ?? {},
      status: r.status,
      version: Number(r.version),
    }));
  }

  async insertMaintenanceEvent(event: MaintenanceEventRecord, client?: PoolClient): Promise<void> {
    const runner = this.getRunner(client);
    await runner.query(
      `INSERT INTO fleet.maintenance_events (
         id, tenant_id, vehicle_id, maintenance_plan_id, event_type,
         scheduled_at, performed_at, odometer, status, cost_amount, currency_code, notes, version
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
      [
        event.id,
        event.tenantId,
        event.vehicleId,
        event.maintenancePlanId ?? null,
        event.eventType,
        event.scheduledAt ?? null,
        event.performedAt ?? null,
        event.odometer ?? null,
        event.status,
        event.costAmount,
        event.currencyCode,
        event.notes ?? null,
        event.version,
      ],
    );
  }

  async completeMaintenanceEvent(
    eventId: string,
    performedAt: Date,
    odometer: number | undefined,
    costAmount: string,
    notes: string | undefined,
    client?: PoolClient,
  ): Promise<MaintenanceEventRecord | null> {
    const runner = this.getRunner(client);
    const res = await runner.query<{
      id: string;
      tenant_id: string;
      vehicle_id: string;
      maintenance_plan_id: string | null;
      event_type: 'PREVENTIVE' | 'CORRECTIVE';
      scheduled_at: Date | null;
      performed_at: Date | null;
      odometer: number | null;
      status: 'SCHEDULED' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED';
      cost_amount: string;
      currency_code: string;
      notes: string | null;
      version: string | number;
    }>(
      `UPDATE fleet.maintenance_events SET
         status = 'COMPLETED',
         performed_at = $1,
         odometer = COALESCE($2, odometer),
         cost_amount = $3,
         notes = COALESCE($4, notes),
         version = version + 1,
         updated_at = now()
       WHERE id = $5
       RETURNING id, tenant_id, vehicle_id, maintenance_plan_id, event_type,
                 scheduled_at, performed_at, odometer, status, cost_amount, currency_code, notes, version`,
      [performedAt, odometer ?? null, costAmount, notes ?? null, eventId],
    );
    if (res.rows.length === 0) return null;
    const r = res.rows[0];
    return {
      id: r.id,
      tenantId: r.tenant_id,
      vehicleId: r.vehicle_id,
      maintenancePlanId: r.maintenance_plan_id ?? undefined,
      eventType: r.event_type,
      scheduledAt: r.scheduled_at ? new Date(r.scheduled_at) : undefined,
      performedAt: r.performed_at ? new Date(r.performed_at) : undefined,
      odometer: r.odometer !== null ? Number(r.odometer) : undefined,
      status: r.status,
      costAmount: String(r.cost_amount),
      currencyCode: r.currency_code,
      notes: r.notes ?? undefined,
      version: Number(r.version),
    };
  }

  async listMaintenanceEventsByVehicle(
    vehicleId: string,
    client?: PoolClient,
  ): Promise<MaintenanceEventRecord[]> {
    const runner = this.getRunner(client);
    const res = await runner.query<{
      id: string;
      tenant_id: string;
      vehicle_id: string;
      maintenance_plan_id: string | null;
      event_type: 'PREVENTIVE' | 'CORRECTIVE';
      scheduled_at: Date | null;
      performed_at: Date | null;
      odometer: number | null;
      status: 'SCHEDULED' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED';
      cost_amount: string;
      currency_code: string;
      notes: string | null;
      version: string | number;
    }>(
      `SELECT id, tenant_id, vehicle_id, maintenance_plan_id, event_type,
              scheduled_at, performed_at, odometer, status, cost_amount, currency_code, notes, version
       FROM fleet.maintenance_events
       WHERE vehicle_id = $1
       ORDER BY created_at DESC`,
      [vehicleId],
    );

    return res.rows.map((r) => ({
      id: r.id,
      tenantId: r.tenant_id,
      vehicleId: r.vehicle_id,
      maintenancePlanId: r.maintenance_plan_id ?? undefined,
      eventType: r.event_type,
      scheduledAt: r.scheduled_at ? new Date(r.scheduled_at) : undefined,
      performedAt: r.performed_at ? new Date(r.performed_at) : undefined,
      odometer: r.odometer !== null ? Number(r.odometer) : undefined,
      status: r.status,
      costAmount: String(r.cost_amount),
      currencyCode: r.currency_code,
      notes: r.notes ?? undefined,
      version: Number(r.version),
    }));
  }

  async upsertDocumentAlertPolicy(
    tenantId: string,
    input: {
      documentScope: 'VEHICLE' | 'DRIVER';
      documentType: string;
      daysBefore: number[];
      autoBlockOnExpiry: boolean;
    },
    now: Date,
    client?: PoolClient,
  ): Promise<DocumentAlertPolicyRecord> {
    const runner = this.getRunner(client);
    const res = await runner.query<{
      id: string;
      tenant_id: string;
      document_scope: 'VEHICLE' | 'DRIVER';
      document_type: string;
      days_before: number[];
      auto_block_on_expiry: boolean;
    }>(
      `INSERT INTO fleet.document_alert_policies (
         tenant_id, document_scope, document_type, days_before, auto_block_on_expiry, updated_at
       ) VALUES ($1, $2, $3, $4::int[], $5, $6)
       ON CONFLICT (tenant_id, document_scope, document_type) DO UPDATE SET
         days_before = EXCLUDED.days_before,
         auto_block_on_expiry = EXCLUDED.auto_block_on_expiry,
         version = fleet.document_alert_policies.version + 1,
         updated_at = EXCLUDED.updated_at
       RETURNING id, tenant_id, document_scope, document_type, days_before, auto_block_on_expiry`,
      [tenantId, input.documentScope, input.documentType, input.daysBefore, input.autoBlockOnExpiry, now],
    );
    const r = res.rows[0];
    return {
      id: r.id,
      tenantId: r.tenant_id,
      documentScope: r.document_scope,
      documentType: r.document_type,
      daysBefore: r.days_before.map(Number),
      autoBlockOnExpiry: Boolean(r.auto_block_on_expiry),
    };
  }

  async listDocumentAlertPolicies(client?: PoolClient): Promise<DocumentAlertPolicyRecord[]> {
    const runner = this.getRunner(client);
    const res = await runner.query<{
      id: string;
      tenant_id: string;
      document_scope: 'VEHICLE' | 'DRIVER';
      document_type: string;
      days_before: number[];
      auto_block_on_expiry: boolean;
    }>(
      `SELECT id, tenant_id, document_scope, document_type, days_before, auto_block_on_expiry
       FROM fleet.document_alert_policies`,
    );
    return res.rows.map((r) => ({
      id: r.id,
      tenantId: r.tenant_id,
      documentScope: r.document_scope,
      documentType: r.document_type,
      daysBefore: r.days_before.map(Number),
      autoBlockOnExpiry: Boolean(r.auto_block_on_expiry),
    }));
  }

  async listVehicleDocuments(client?: PoolClient): Promise<VehicleDocumentRow[]> {
    const runner = this.getRunner(client);
    const res = await runner.query<{
      id: string;
      vehicle_id: string;
      document_type: string;
      expires_at: Date | null;
      status: string;
    }>(
      `SELECT id, vehicle_id, document_type, expires_at, status
       FROM fleet.vehicle_documents`,
    );
    return res.rows.map((r) => ({
      id: r.id,
      vehicleId: r.vehicle_id,
      documentType: r.document_type,
      expiresAt: r.expires_at ? new Date(r.expires_at) : undefined,
      status: r.status,
    }));
  }

  async markVehicleDocumentExpired(documentId: string, client?: PoolClient): Promise<void> {
    const runner = this.getRunner(client);
    await runner.query(
      `UPDATE fleet.vehicle_documents SET status = 'EXPIRED', version = version + 1, updated_at = now() WHERE id = $1`,
      [documentId],
    );
  }

  async findFutureActiveTripIdsByVehicle(
    vehicleId: string,
    now: Date,
    client?: PoolClient,
  ): Promise<string[]> {
    const runner = this.getRunner(client);
    const res = await runner.query<{ trip_id: string }>(
      `SELECT DISTINCT t.id AS trip_id
       FROM transport.vehicle_assignments va
       INNER JOIN transport.trips t ON t.tenant_id = va.tenant_id AND t.id = va.trip_id
       WHERE va.vehicle_id = $1
         AND va.status = 'ACTIVE'
         AND t.status IN ('PLANNED', 'CONFIRMED', 'IN_PROGRESS')
         AND t.planned_start_at >= $2`,
      [vehicleId, now],
    );
    return res.rows.map((r) => r.trip_id);
  }
}
