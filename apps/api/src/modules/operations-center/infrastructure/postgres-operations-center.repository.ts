import { Inject, Injectable } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { POSTGRES_POOL } from '../../../common/database/database.module';
import { OperationalAlert, type OperationalAlertProps } from '../domain/operational-alert.entity';
import type {
  ActiveTripSummaryItem,
  FleetVehiclePositionItem,
  IOperationsCenterRepository,
  OperationsOverviewReadModel,
  RetentionPolicyRecord,
} from '../domain/operations-center.repository';
import {
  type OperationalAlertSeverity,
  type OperationalAlertStatus,
  type OperationalAlertType,
  OperationsCenterDomainError,
} from '../domain/operations-center.types';

interface AlertRow {
  id: string;
  tenant_id: string;
  trip_id: string | null;
  vehicle_id: string | null;
  alert_type: OperationalAlertType;
  severity: OperationalAlertSeverity;
  status: OperationalAlertStatus;
  detected_at: Date;
  acknowledged_at: Date | null;
  acknowledged_by: string | null;
  resolved_at: Date | null;
  resolved_by: string | null;
  resolution_note: string | null;
  detector_version: string | null;
  evidence: Record<string, unknown>;
  version: string | number;
}

@Injectable()
export class PostgresOperationsCenterRepository implements IOperationsCenterRepository {
  constructor(
    @Inject(POSTGRES_POOL)
    private readonly pool: Pool,
  ) {}

  private getRunner(client?: PoolClient): Pool | PoolClient {
    return client ?? this.pool;
  }

  async saveAlert(alert: OperationalAlert, client?: PoolClient): Promise<void> {
    const runner = this.getRunner(client);
    const existing = await runner.query<{ version: string | number }>(
      `SELECT version FROM tracking.operational_alerts WHERE id = $1`,
      [alert.id],
    );

    if (existing.rows.length === 0) {
      await runner.query(
        `INSERT INTO tracking.operational_alerts (
           id, tenant_id, trip_id, vehicle_id, alert_type, severity, status,
           detected_at, acknowledged_at, acknowledged_by,
           resolved_at, resolved_by, resolution_note, detector_version, evidence, version
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15::jsonb, $16)`,
        [
          alert.id,
          alert.tenantId,
          alert.tripId ?? null,
          alert.vehicleId ?? null,
          alert.alertType,
          alert.severity,
          alert.status,
          alert.detectedAt,
          alert.acknowledgedAt ?? null,
          alert.acknowledgedBy ?? null,
          alert.resolvedAt ?? null,
          alert.resolvedBy ?? null,
          alert.resolutionNote ?? null,
          alert.detectorVersion ?? 'v1',
          JSON.stringify(alert.evidence),
          alert.version,
        ],
      );
    } else {
      const res = await runner.query(
        `UPDATE tracking.operational_alerts SET
           status = $1,
           acknowledged_at = $2,
           acknowledged_by = $3,
           resolved_at = $4,
           resolved_by = $5,
           resolution_note = $6,
           version = version + 1
         WHERE id = $7 AND tenant_id = $8 AND version = $9
         RETURNING version`,
        [
          alert.status,
          alert.acknowledgedAt ?? null,
          alert.acknowledgedBy ?? null,
          alert.resolvedAt ?? null,
          alert.resolvedBy ?? null,
          alert.resolutionNote ?? null,
          alert.id,
          alert.tenantId,
          alert.version,
        ],
      );
      if (res.rowCount === 0) {
        throw new OperationsCenterDomainError(
          `Optimistic lock conflict updating alert ${alert.id}`,
          'OPTIMISTIC_LOCK_CONFLICT',
        );
      }
    }
  }

  async findAlertById(alertId: string, client?: PoolClient): Promise<OperationalAlert | null> {
    const runner = this.getRunner(client);
    const res = await runner.query<AlertRow>(
      `SELECT id, tenant_id, trip_id, vehicle_id, alert_type, severity, status,
              detected_at, acknowledged_at, acknowledged_by,
              resolved_at, resolved_by, resolution_note, detector_version, evidence, version
       FROM tracking.operational_alerts
       WHERE id = $1`,
      [alertId],
    );
    if (res.rows.length === 0) return null;
    return this.mapAlert(res.rows[0]);
  }

  async listAlerts(
    status?: OperationalAlertStatus,
    limit = 100,
    client?: PoolClient,
  ): Promise<OperationalAlert[]> {
    const runner = this.getRunner(client);
    const res = status
      ? await runner.query<AlertRow>(
          `SELECT id, tenant_id, trip_id, vehicle_id, alert_type, severity, status,
                  detected_at, acknowledged_at, acknowledged_by,
                  resolved_at, resolved_by, resolution_note, detector_version, evidence, version
           FROM tracking.operational_alerts
           WHERE status = $1
           ORDER BY detected_at DESC
           LIMIT $2`,
          [status, limit],
        )
      : await runner.query<AlertRow>(
          `SELECT id, tenant_id, trip_id, vehicle_id, alert_type, severity, status,
                  detected_at, acknowledged_at, acknowledged_by,
                  resolved_at, resolved_by, resolution_note, detector_version, evidence, version
           FROM tracking.operational_alerts
           ORDER BY detected_at DESC
           LIMIT $1`,
          [limit],
        );

    return res.rows.map((r) => this.mapAlert(r));
  }

  async getOverview(client?: PoolClient): Promise<OperationsOverviewReadModel> {
    const runner = this.getRunner(client);
    const res = await runner.query<{
      active_trips: string;
      tracked_vehicles: string;
      open_alerts: string;
      critical_alerts: string;
      active_sessions: string;
    }>(`
      SELECT
        (SELECT count(*)::text FROM transport.trips WHERE status IN ('CONFIRMED', 'IN_PROGRESS')) AS active_trips,
        (SELECT count(*)::text FROM tracking.current_positions WHERE subject_type = 'VEHICLE') AS tracked_vehicles,
        (SELECT count(*)::text FROM tracking.operational_alerts WHERE status IN ('OPEN', 'ACKNOWLEDGED')) AS open_alerts,
        (SELECT count(*)::text FROM tracking.operational_alerts WHERE status IN ('OPEN', 'ACKNOWLEDGED') AND severity = 'CRITICAL') AS critical_alerts,
        (SELECT count(*)::text FROM tracking.operational_tracking_sessions WHERE status = 'ACTIVE') AS active_sessions
    `);

    const row = res.rows[0];
    return {
      activeTripsCount: Number(row.active_trips),
      trackedVehiclesCount: Number(row.tracked_vehicles),
      openAlertsCount: Number(row.open_alerts),
      criticalAlertsCount: Number(row.critical_alerts),
      activeSessionsCount: Number(row.active_sessions),
    };
  }

  async listActiveTrips(client?: PoolClient): Promise<ActiveTripSummaryItem[]> {
    const runner = this.getRunner(client);
    const res = await runner.query<{
      id: string;
      status: string;
      planned_start_at: Date;
      planned_end_at: Date | null;
      vehicle_id: string | null;
      driver_id: string | null;
      passenger_count: string;
    }>(`
      SELECT t.id, t.status, t.planned_start_at, t.planned_end_at,
             va.vehicle_id, da.driver_id,
             (SELECT count(*)::text FROM transport.trip_passengers tp WHERE tp.trip_id = t.id AND tp.status NOT IN ('CANCELLED', 'NO_SHOW')) AS passenger_count
      FROM transport.trips t
      LEFT JOIN transport.vehicle_assignments va ON va.tenant_id = t.tenant_id AND va.trip_id = t.id AND va.status = 'ACTIVE'
      LEFT JOIN transport.driver_assignments da ON da.tenant_id = t.tenant_id AND da.trip_id = t.id AND da.status = 'ACTIVE'
      WHERE t.status IN ('CONFIRMED', 'IN_PROGRESS')
      ORDER BY t.planned_start_at ASC
    `);

    return res.rows.map((r) => ({
      tripId: r.id,
      status: r.status,
      plannedStartAt: new Date(r.planned_start_at).toISOString(),
      plannedEndAt: r.planned_end_at ? new Date(r.planned_end_at).toISOString() : undefined,
      vehicleId: r.vehicle_id ?? undefined,
      driverId: r.driver_id ?? undefined,
      passengerCount: Number(r.passenger_count),
    }));
  }

  async listFleetMap(client?: PoolClient): Promise<FleetVehiclePositionItem[]> {
    const runner = this.getRunner(client);
    const res = await runner.query<{
      id: string;
      fleet_code: string;
      plate: string;
      status: string;
      trip_id: string | null;
      latitude: number | null;
      longitude: number | null;
      speed_mps: number | null;
      recorded_at_device: Date | null;
    }>(`
      SELECT v.id, v.fleet_code, v.plate, v.status,
             cp.trip_id,
             ST_Y(cp.point::geometry) AS latitude,
             ST_X(cp.point::geometry) AS longitude,
             cp.speed_mps,
             cp.recorded_at_device
      FROM fleet.vehicles v
      LEFT JOIN tracking.current_positions cp
        ON cp.tenant_id = v.tenant_id AND cp.subject_type = 'VEHICLE' AND cp.subject_id = v.id
      ORDER BY v.fleet_code ASC
    `);

    return res.rows.map((r) => ({
      vehicleId: r.id,
      fleetCode: r.fleet_code,
      plate: r.plate,
      status: r.status,
      tripId: r.trip_id ?? undefined,
      latitude: r.latitude !== null ? Number(r.latitude) : undefined,
      longitude: r.longitude !== null ? Number(r.longitude) : undefined,
      speedMps: r.speed_mps !== null ? Number(r.speed_mps) : undefined,
      recordedAtDevice: r.recorded_at_device ? new Date(r.recorded_at_device).toISOString() : undefined,
    }));
  }

  async getTripContext(tripId: string, client?: PoolClient): Promise<Record<string, unknown> | null> {
    const runner = this.getRunner(client);
    const tripRes = await runner.query<{
      id: string;
      status: string;
      planned_start_at: Date;
      planned_end_at: Date | null;
      version: string | number;
      vehicle_id: string | null;
      driver_id: string | null;
    }>(
      `SELECT t.id, t.status, t.planned_start_at, t.planned_end_at, t.version,
              va.vehicle_id, da.driver_id
       FROM transport.trips t
       LEFT JOIN transport.vehicle_assignments va ON va.tenant_id = t.tenant_id AND va.trip_id = t.id AND va.status = 'ACTIVE'
       LEFT JOIN transport.driver_assignments da ON da.tenant_id = t.tenant_id AND da.trip_id = t.id AND da.status = 'ACTIVE'
       WHERE t.id = $1`,
      [tripId],
    );
    if (tripRes.rows.length === 0) return null;
    const trip = tripRes.rows[0];

    const alertsRes = await runner.query<AlertRow>(
      `SELECT id, tenant_id, trip_id, vehicle_id, alert_type, severity, status,
              detected_at, acknowledged_at, acknowledged_by,
              resolved_at, resolved_by, resolution_note, detector_version, evidence, version
       FROM tracking.operational_alerts
       WHERE trip_id = $1
       ORDER BY detected_at DESC`,
      [tripId],
    );

    return {
      tripId: trip.id,
      status: trip.status,
      plannedStartAt: new Date(trip.planned_start_at).toISOString(),
      plannedEndAt: trip.planned_end_at ? new Date(trip.planned_end_at).toISOString() : undefined,
      version: Number(trip.version),
      vehicleId: trip.vehicle_id ?? undefined,
      driverId: trip.driver_id ?? undefined,
      alerts: alertsRes.rows.map((a) => ({
        id: a.id,
        alertType: a.alert_type,
        severity: a.severity,
        status: a.status,
        detectedAt: new Date(a.detected_at).toISOString(),
      })),
    };
  }

  async isPassengerLinkedToTrip(
    employeeId: string,
    tripId: string,
    client?: PoolClient,
  ): Promise<boolean> {
    const runner = this.getRunner(client);
    const res = await runner.query<{ ok: number }>(
      `SELECT 1 AS ok
       FROM transport.trip_passengers tp
       INNER JOIN transport.trips t ON t.tenant_id = tp.tenant_id AND t.id = tp.trip_id
       WHERE tp.employee_id = $1
         AND tp.trip_id = $2
         AND t.status IN ('CONFIRMED', 'IN_PROGRESS')
         AND tp.status NOT IN ('CANCELLED', 'NO_SHOW', 'DROPPED_OFF')
       LIMIT 1`,
      [employeeId, tripId],
    );
    return res.rows.length > 0;
  }

  async isPassengerLinkedToVehicle(
    employeeId: string,
    vehicleId: string,
    client?: PoolClient,
  ): Promise<boolean> {
    const runner = this.getRunner(client);
    const res = await runner.query<{ ok: number }>(
      `SELECT 1 AS ok
       FROM transport.trip_passengers tp
       INNER JOIN transport.trips t ON t.tenant_id = tp.tenant_id AND t.id = tp.trip_id
       INNER JOIN transport.vehicle_assignments va
         ON va.tenant_id = t.tenant_id AND va.trip_id = t.id AND va.status = 'ACTIVE'
       WHERE tp.employee_id = $1
         AND va.vehicle_id = $2
         AND t.status IN ('CONFIRMED', 'IN_PROGRESS')
         AND tp.status NOT IN ('CANCELLED', 'NO_SHOW', 'DROPPED_OFF')
       LIMIT 1`,
      [employeeId, vehicleId],
    );
    return res.rows.length > 0;
  }

  async isDriverLinkedToTrip(
    driverId: string,
    tripId: string,
    client?: PoolClient,
  ): Promise<boolean> {
    const runner = this.getRunner(client);
    const res = await runner.query<{ ok: number }>(
      `SELECT 1 AS ok
       FROM transport.driver_assignments da
       INNER JOIN transport.trips t ON t.tenant_id = da.tenant_id AND t.id = da.trip_id
       WHERE da.driver_id = $1
         AND da.trip_id = $2
         AND da.status = 'ACTIVE'
         AND t.status IN ('PLANNED', 'CONFIRMED', 'IN_PROGRESS')
       LIMIT 1`,
      [driverId, tripId],
    );
    return res.rows.length > 0;
  }

  async upsertRetentionPolicy(
    tenantId: string,
    positionRetentionDays: number,
    now: Date,
    client?: PoolClient,
  ): Promise<RetentionPolicyRecord> {
    const runner = this.getRunner(client);
    const res = await runner.query<{
      tenant_id: string;
      position_retention_days: number;
      last_purged_at: Date | null;
      updated_at: Date;
    }>(
      `INSERT INTO tracking.retention_policies (tenant_id, position_retention_days, updated_at)
       VALUES ($1, $2, $3)
       ON CONFLICT (tenant_id) DO UPDATE SET
         position_retention_days = EXCLUDED.position_retention_days,
         updated_at = EXCLUDED.updated_at
       RETURNING tenant_id, position_retention_days, last_purged_at, updated_at`,
      [tenantId, positionRetentionDays, now],
    );

    const row = res.rows[0];
    return {
      tenantId: row.tenant_id,
      positionRetentionDays: Number(row.position_retention_days),
      lastPurgedAt: row.last_purged_at ? new Date(row.last_purged_at) : undefined,
      updatedAt: new Date(row.updated_at),
    };
  }

  async purgeExpiredPositions(
    tenantId: string,
    cutoffDate: Date,
    now: Date,
    client?: PoolClient,
  ): Promise<number> {
    const runner = this.getRunner(client);
    const delRes = await runner.query(
      `DELETE FROM tracking.position_events
       WHERE tenant_id = $1 AND received_at_server < $2`,
      [tenantId, cutoffDate],
    );

    await runner.query(
      `INSERT INTO tracking.retention_policies (tenant_id, position_retention_days, last_purged_at, updated_at)
       VALUES ($1, 90, $2, $2)
       ON CONFLICT (tenant_id) DO UPDATE SET
         last_purged_at = EXCLUDED.last_purged_at,
         updated_at = EXCLUDED.updated_at`,
      [tenantId, now],
    );

    return delRes.rowCount ?? 0;
  }

  private mapAlert(r: AlertRow): OperationalAlert {
    const props: OperationalAlertProps = {
      id: r.id,
      tenantId: r.tenant_id,
      tripId: r.trip_id ?? undefined,
      vehicleId: r.vehicle_id ?? undefined,
      alertType: r.alert_type,
      severity: r.severity,
      status: r.status,
      detectedAt: new Date(r.detected_at),
      acknowledgedAt: r.acknowledged_at ? new Date(r.acknowledged_at) : undefined,
      acknowledgedBy: r.acknowledged_by ?? undefined,
      resolvedAt: r.resolved_at ? new Date(r.resolved_at) : undefined,
      resolvedBy: r.resolved_by ?? undefined,
      resolutionNote: r.resolution_note ?? undefined,
      detectorVersion: r.detector_version ?? undefined,
      evidence: r.evidence ?? {},
      version: Number(r.version),
    };
    return OperationalAlert.reconstitute(props);
  }
}
