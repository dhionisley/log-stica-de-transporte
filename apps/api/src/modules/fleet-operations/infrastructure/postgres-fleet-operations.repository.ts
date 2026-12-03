import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { POSTGRES_POOL } from '../../../common/database/database.module';
import {
  VehicleInspection,
  type VehicleInspectionProps,
} from '../domain/vehicle-inspection.entity';
import {
  VehicleHandover,
  type DetectedDivergence,
  type HandoverRecordSnapshot,
  type VehicleHandoverProps,
} from '../domain/vehicle-handover.entity';
import type {
  IFleetOperationsRepository,
  PersistedHandoverDivergence,
} from '../domain/fleet-operations.repository';
import {
  type HandoverDamageItem,
  type HandoverDivergenceSeverity,
  type HandoverDivergenceType,
  type HandoverRecordType,
  type HandoverStatus,
  type InspectionItemInput,
  type InspectionItemResult,
  type InspectionItemSeverity,
  type InspectionStatus,
  FleetOperationsDomainError,
} from '../domain/fleet-operations.types';

interface InspectionRow {
  id: string;
  tenant_id: string;
  vehicle_id: string;
  inspection_week: string;
  driver_id: string;
  odometer: number;
  status: InspectionStatus;
  submitted_at: Date;
  reviewed_by: string | null;
  reviewed_at: Date | null;
  review_notes: string | null;
  version: string | number;
}

interface InspectionItemRow {
  item_code: string;
  result: InspectionItemResult;
  severity: InspectionItemSeverity;
  notes: string | null;
}

interface HandoverRow {
  id: string;
  tenant_id: string;
  vehicle_id: string;
  outgoing_driver_id: string;
  incoming_driver_id: string;
  status: HandoverStatus;
  opened_at: Date;
  completed_at: Date | null;
  version: string | number;
}

@Injectable()
export class PostgresFleetOperationsRepository implements IFleetOperationsRepository {
  constructor(
    @Inject(POSTGRES_POOL)
    private readonly pool: Pool,
  ) {}

  private getRunner(client?: PoolClient): Pool | PoolClient {
    return client ?? this.pool;
  }

  async saveInspection(inspection: VehicleInspection, client?: PoolClient): Promise<void> {
    const runner = this.getRunner(client);
    const existing = await runner.query<{ version: string | number }>(
      `SELECT version FROM fleet.vehicle_inspections WHERE id = $1`,
      [inspection.id],
    );

    if (existing.rows.length === 0) {
      await runner.query(
        `INSERT INTO fleet.vehicle_inspections (
           id, tenant_id, vehicle_id, inspection_week, driver_id, odometer,
           status, submitted_at, reviewed_by, reviewed_at, review_notes, version
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
        [
          inspection.id,
          inspection.tenantId,
          inspection.vehicleId,
          inspection.inspectionWeek,
          inspection.driverId,
          inspection.odometer,
          inspection.status,
          inspection.submittedAt,
          inspection.reviewedBy ?? null,
          inspection.reviewedAt ?? null,
          inspection.reviewNotes ?? null,
          inspection.version,
        ],
      );

      for (const item of inspection.items) {
        await runner.query(
          `INSERT INTO fleet.inspection_items (
             id, tenant_id, inspection_id, item_code, result, severity, notes
           ) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [
            randomUUID(),
            inspection.tenantId,
            inspection.id,
            item.itemCode,
            item.result,
            item.severity,
            item.notes ?? null,
          ],
        );
      }
    } else {
      const res = await runner.query(
        `UPDATE fleet.vehicle_inspections SET
           status = $1,
           reviewed_by = $2,
           reviewed_at = $3,
           review_notes = $4,
           version = version + 1,
           updated_at = now()
         WHERE id = $5 AND tenant_id = $6 AND version = $7
         RETURNING version`,
        [
          inspection.status,
          inspection.reviewedBy ?? null,
          inspection.reviewedAt ?? null,
          inspection.reviewNotes ?? null,
          inspection.id,
          inspection.tenantId,
          inspection.version,
        ],
      );
      if (res.rowCount === 0) {
        throw new FleetOperationsDomainError(
          `Optimistic lock conflict for inspection ${inspection.id}`,
          'OPTIMISTIC_LOCK_CONFLICT',
        );
      }
    }
  }

  async findInspectionById(id: string, client?: PoolClient): Promise<VehicleInspection | null> {
    const runner = this.getRunner(client);
    const res = await runner.query<InspectionRow>(
      `SELECT id, tenant_id, vehicle_id, inspection_week, driver_id, odometer,
              status, submitted_at, reviewed_by, reviewed_at, review_notes, version
       FROM fleet.vehicle_inspections
       WHERE id = $1`,
      [id],
    );
    if (res.rows.length === 0) return null;
    const row = res.rows[0];
    const itemsRes = await runner.query<InspectionItemRow>(
      `SELECT item_code, result, severity, notes
       FROM fleet.inspection_items
       WHERE inspection_id = $1`,
      [row.id],
    );
    return this.mapInspection(row, itemsRes.rows);
  }

  async listInspectionsByVehicle(
    vehicleId: string,
    client?: PoolClient,
  ): Promise<VehicleInspection[]> {
    const runner = this.getRunner(client);
    const res = await runner.query<InspectionRow>(
      `SELECT id, tenant_id, vehicle_id, inspection_week, driver_id, odometer,
              status, submitted_at, reviewed_by, reviewed_at, review_notes, version
       FROM fleet.vehicle_inspections
       WHERE vehicle_id = $1
       ORDER BY submitted_at DESC`,
      [vehicleId],
    );

    const results: VehicleInspection[] = [];
    for (const row of res.rows) {
      const itemsRes = await runner.query<InspectionItemRow>(
        `SELECT item_code, result, severity, notes
         FROM fleet.inspection_items
         WHERE inspection_id = $1`,
        [row.id],
      );
      results.push(this.mapInspection(row, itemsRes.rows));
    }
    return results;
  }

  async updateVehicleOdometerIfHigher(
    vehicleId: string,
    odometer: number,
    client?: PoolClient,
  ): Promise<void> {
    const runner = this.getRunner(client);
    await runner.query(
      `UPDATE fleet.vehicles
       SET odometer_km = GREATEST(odometer_km, $1), updated_at = now()
       WHERE id = $2`,
      [odometer, vehicleId],
    );
  }

  async blockVehicleOperationalStatus(vehicleId: string, client?: PoolClient): Promise<void> {
    const runner = this.getRunner(client);
    await runner.query(
      `UPDATE fleet.vehicles
       SET operational_status = 'OUT_OF_SERVICE', version = version + 1, updated_at = now()
       WHERE id = $1`,
      [vehicleId],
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

  async saveHandover(handover: VehicleHandover, client?: PoolClient): Promise<void> {
    const runner = this.getRunner(client);
    const existing = await runner.query<{ version: string | number }>(
      `SELECT version FROM fleet.vehicle_handovers WHERE id = $1`,
      [handover.id],
    );

    if (existing.rows.length === 0) {
      await runner.query(
        `INSERT INTO fleet.vehicle_handovers (
           id, tenant_id, vehicle_id, outgoing_driver_id, incoming_driver_id,
           status, opened_at, completed_at, version
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [
          handover.id,
          handover.tenantId,
          handover.vehicleId,
          handover.outgoingDriverId,
          handover.incomingDriverId,
          handover.status,
          handover.openedAt,
          handover.completedAt ?? null,
          handover.version,
        ],
      );
    } else {
      const res = await runner.query(
        `UPDATE fleet.vehicle_handovers SET
           status = $1,
           completed_at = $2,
           version = version + 1
         WHERE id = $3 AND tenant_id = $4 AND version = $5
         RETURNING version`,
        [
          handover.status,
          handover.completedAt ?? null,
          handover.id,
          handover.tenantId,
          handover.version,
        ],
      );
      if (res.rowCount === 0) {
        throw new FleetOperationsDomainError(
          `Optimistic lock conflict for handover ${handover.id}`,
          'OPTIMISTIC_LOCK_CONFLICT',
        );
      }
    }
  }

  async findHandoverById(id: string, client?: PoolClient): Promise<VehicleHandover | null> {
    const runner = this.getRunner(client);
    const res = await runner.query<HandoverRow>(
      `SELECT id, tenant_id, vehicle_id, outgoing_driver_id, incoming_driver_id,
              status, opened_at, completed_at, version
       FROM fleet.vehicle_handovers
       WHERE id = $1`,
      [id],
    );
    if (res.rows.length === 0) return null;
    const r = res.rows[0];
    const props: VehicleHandoverProps = {
      id: r.id,
      tenantId: r.tenant_id,
      vehicleId: r.vehicle_id,
      outgoingDriverId: r.outgoing_driver_id,
      incomingDriverId: r.incoming_driver_id,
      status: r.status,
      openedAt: new Date(r.opened_at),
      completedAt: r.completed_at ? new Date(r.completed_at) : undefined,
      version: Number(r.version),
    };
    return VehicleHandover.reconstitute(props);
  }

  async insertHandoverRecord(
    tenantId: string,
    handoverId: string,
    record: HandoverRecordSnapshot,
    client?: PoolClient,
  ): Promise<void> {
    const runner = this.getRunner(client);
    await runner.query(
      `INSERT INTO fleet.handover_records (
         id, tenant_id, handover_id, record_type, driver_id, odometer, fuel_level, damages, recorded_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9)`,
      [
        record.id,
        tenantId,
        handoverId,
        record.recordType,
        record.driverId,
        record.odometer,
        record.fuelLevel,
        JSON.stringify(record.damages),
        record.recordedAt,
      ],
    );
  }

  async listHandoverRecords(
    handoverId: string,
    client?: PoolClient,
  ): Promise<HandoverRecordSnapshot[]> {
    const runner = this.getRunner(client);
    const res = await runner.query<{
      id: string;
      record_type: HandoverRecordType;
      driver_id: string;
      odometer: number;
      fuel_level: number;
      damages: HandoverDamageItem[];
      recorded_at: Date;
    }>(
      `SELECT id, record_type, driver_id, odometer, fuel_level, damages, recorded_at
       FROM fleet.handover_records
       WHERE handover_id = $1
       ORDER BY recorded_at ASC`,
      [handoverId],
    );

    return res.rows.map((r) => ({
      id: r.id,
      recordType: r.record_type,
      driverId: r.driver_id,
      odometer: Number(r.odometer),
      fuelLevel: Number(r.fuel_level),
      damages: Array.isArray(r.damages) ? r.damages : [],
      recordedAt: new Date(r.recorded_at),
    }));
  }

  async insertHandoverDivergences(
    tenantId: string,
    handoverId: string,
    divergences: DetectedDivergence[],
    now: Date,
    client?: PoolClient,
  ): Promise<PersistedHandoverDivergence[]> {
    const runner = this.getRunner(client);
    const inserted: PersistedHandoverDivergence[] = [];

    for (const d of divergences) {
      const id = randomUUID();
      await runner.query(
        `INSERT INTO fleet.handover_divergences (
           id, tenant_id, handover_id, divergence_type, description, severity, status, created_at
         ) VALUES ($1, $2, $3, $4, $5, $6, 'OPEN', $7)`,
        [id, tenantId, handoverId, d.divergenceType, d.description, d.severity, now],
      );
      inserted.push({
        id,
        handoverId,
        divergenceType: d.divergenceType,
        description: d.description,
        severity: d.severity,
        status: 'OPEN',
        createdAt: now,
      });
    }

    return inserted;
  }

  async listHandoverDivergences(
    handoverId: string,
    client?: PoolClient,
  ): Promise<PersistedHandoverDivergence[]> {
    const runner = this.getRunner(client);
    const res = await runner.query<{
      id: string;
      handover_id: string;
      divergence_type: HandoverDivergenceType;
      description: string;
      severity: HandoverDivergenceSeverity;
      status: 'OPEN' | 'REVIEWED' | 'RESOLVED';
      created_at: Date;
    }>(
      `SELECT id, handover_id, divergence_type, description, severity, status, created_at
       FROM fleet.handover_divergences
       WHERE handover_id = $1
       ORDER BY created_at ASC`,
      [handoverId],
    );

    return res.rows.map((r) => ({
      id: r.id,
      handoverId: r.handover_id,
      divergenceType: r.divergence_type,
      description: r.description,
      severity: r.severity,
      status: r.status,
      createdAt: new Date(r.created_at),
    }));
  }

  private mapInspection(row: InspectionRow, itemRows: InspectionItemRow[]): VehicleInspection {
    const items: InspectionItemInput[] = itemRows.map((i) => ({
      itemCode: i.item_code,
      result: i.result,
      severity: i.severity,
      notes: i.notes ?? undefined,
    }));
    const props: VehicleInspectionProps = {
      id: row.id,
      tenantId: row.tenant_id,
      vehicleId: row.vehicle_id,
      inspectionWeek: row.inspection_week,
      driverId: row.driver_id,
      odometer: Number(row.odometer),
      status: row.status,
      items,
      submittedAt: new Date(row.submitted_at),
      reviewedBy: row.reviewed_by ?? undefined,
      reviewedAt: row.reviewed_at ? new Date(row.reviewed_at) : undefined,
      reviewNotes: row.review_notes ?? undefined,
      version: Number(row.version),
    };
    return VehicleInspection.reconstitute(props);
  }
}
