import { Inject, Injectable } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { POSTGRES_POOL } from '../../../common/database/database.module';
import {
  NO_SHOW_TOLERANCE_SECONDS,
  PASSENGER_CANCELLATION_CUTOFF_SECONDS,
} from '../../boarding/domain/boarding.types';
import type {
  IMobileSyncRepository,
  MobileDeviceRecord,
  PersistedMobileCommand,
  ServerChangeRecord,
} from '../domain/mobile-sync.repository';
import type {
  DriverOperationPackage,
  MobileCommandType,
  MobileDeviceStatus,
  MobilePlatform,
  MobileSyncResultStatus,
  PassengerOperationPackage,
} from '../domain/mobile-sync.types';

interface DeviceRow {
  id: string;
  tenant_id: string;
  user_id: string | null;
  platform: MobilePlatform;
  app_version: string;
  device_public_id: string;
  status: MobileDeviceStatus;
  last_seen_at: Date;
}

interface CommandRow {
  id: string;
  tenant_id: string;
  client_event_id: string;
  device_id: string | null;
  actor_id: string | null;
  aggregate_type: string;
  aggregate_id: string;
  known_version: string | number | null;
  device_recorded_at: Date;
  server_received_at: Date;
  command_type: MobileCommandType;
  payload: Record<string, unknown>;
  status: MobileSyncResultStatus;
  clock_anomaly: boolean;
  resolution: Record<string, unknown>;
}

interface OutboxRow {
  id: string;
  event_type: string;
  aggregate_type: string;
  aggregate_id: string;
  aggregate_version: string | number;
  occurred_at: Date;
  payload: Record<string, unknown>;
}

@Injectable()
export class PostgresMobileSyncRepository implements IMobileSyncRepository {
  constructor(
    @Inject(POSTGRES_POOL)
    private readonly pool: Pool,
  ) {}

  private getRunner(client?: PoolClient): Pool | PoolClient {
    return client ?? this.pool;
  }

  async upsertDevice(
    input: {
      tenantId: string;
      userId?: string;
      platform: MobilePlatform;
      appVersion: string;
      devicePublicId: string;
      now: Date;
    },
    client?: PoolClient,
  ): Promise<MobileDeviceRecord> {
    const runner = this.getRunner(client);
    const res = await runner.query<DeviceRow>(
      `INSERT INTO integration.mobile_devices (
         tenant_id, user_id, platform, app_version, device_public_id, last_seen_at, updated_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $6)
       ON CONFLICT (tenant_id, device_public_id)
       DO UPDATE SET
         user_id = COALESCE(EXCLUDED.user_id, integration.mobile_devices.user_id),
         app_version = EXCLUDED.app_version,
         last_seen_at = EXCLUDED.last_seen_at,
         updated_at = EXCLUDED.updated_at
       RETURNING id, tenant_id, user_id, platform, app_version, device_public_id, status, last_seen_at`,
      [
        input.tenantId,
        input.userId ?? null,
        input.platform,
        input.appVersion,
        input.devicePublicId,
        input.now,
      ],
    );

    const row = res.rows[0];
    return {
      id: row.id,
      tenantId: row.tenant_id,
      userId: row.user_id ?? undefined,
      platform: row.platform,
      appVersion: row.app_version,
      devicePublicId: row.device_public_id,
      status: row.status,
      lastSeenAt: new Date(row.last_seen_at),
    };
  }

  async findCommandByClientEventId(
    tenantId: string,
    clientEventId: string,
    client?: PoolClient,
  ): Promise<PersistedMobileCommand | null> {
    const runner = this.getRunner(client);
    const res = await runner.query<CommandRow>(
      `SELECT id, tenant_id, client_event_id, device_id, actor_id,
              aggregate_type, aggregate_id, known_version,
              device_recorded_at, server_received_at, command_type,
              payload, status, clock_anomaly, resolution
       FROM integration.mobile_commands
       WHERE tenant_id = $1 AND client_event_id = $2`,
      [tenantId, clientEventId],
    );

    if (res.rows.length === 0) return null;
    const row = res.rows[0];
    return {
      id: row.id,
      tenantId: row.tenant_id,
      clientEventId: row.client_event_id,
      deviceId: row.device_id ?? undefined,
      actorId: row.actor_id ?? undefined,
      aggregateType: row.aggregate_type,
      aggregateId: row.aggregate_id,
      knownVersion: row.known_version !== null ? Number(row.known_version) : undefined,
      deviceRecordedAt: new Date(row.device_recorded_at),
      serverReceivedAt: new Date(row.server_received_at),
      commandType: row.command_type,
      payload: row.payload ?? {},
      status: row.status,
      clockAnomaly: Boolean(row.clock_anomaly),
      resolution: row.resolution ?? {},
    };
  }

  async saveCommand(record: PersistedMobileCommand, client?: PoolClient): Promise<void> {
    const runner = this.getRunner(client);
    await runner.query(
      `INSERT INTO integration.mobile_commands (
         id, tenant_id, client_event_id, device_id, actor_id,
         aggregate_type, aggregate_id, known_version,
         device_recorded_at, server_received_at, command_type,
         payload, status, clock_anomaly, resolution
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb, $13, $14, $15::jsonb)
       ON CONFLICT (tenant_id, client_event_id) DO NOTHING`,
      [
        record.id,
        record.tenantId,
        record.clientEventId,
        record.deviceId ?? null,
        record.actorId ?? null,
        record.aggregateType,
        record.aggregateId,
        record.knownVersion ?? null,
        record.deviceRecordedAt,
        record.serverReceivedAt,
        record.commandType,
        JSON.stringify(record.payload),
        record.status,
        record.clockAnomaly,
        JSON.stringify(record.resolution),
      ],
    );
  }

  async listServerChangesSince(
    tenantId: string,
    since: Date,
    limit: number,
    client?: PoolClient,
  ): Promise<ServerChangeRecord[]> {
    const runner = this.getRunner(client);
    const res = await runner.query<OutboxRow>(
      `SELECT id, event_type, aggregate_type, aggregate_id, aggregate_version, occurred_at, payload
       FROM integration.outbox_events
       WHERE tenant_id = $1 AND occurred_at > $2
       ORDER BY occurred_at ASC
       LIMIT $3`,
      [tenantId, since, limit],
    );

    return res.rows.map((row) => ({
      eventId: row.id,
      eventType: row.event_type,
      aggregateType: row.aggregate_type,
      aggregateId: row.aggregate_id,
      aggregateVersion: Number(row.aggregate_version),
      occurredAt: new Date(row.occurred_at),
      payload: row.payload ?? {},
    }));
  }

  async loadDriverOperationPackage(
    tenantId: string,
    driverId: string,
    syncCursor: string,
    generatedAt: Date,
    client?: PoolClient,
  ): Promise<DriverOperationPackage> {
    const runner = this.getRunner(client);
    const policies = {
      noShowToleranceSeconds: NO_SHOW_TOLERANCE_SECONDS,
      passengerCancellationCutoffSeconds: PASSENGER_CANCELLATION_CUTOFF_SECONDS,
    };

    const tripRes = await runner.query<{
      id: string;
      status: string;
      planned_start_at: Date;
      planned_end_at: Date | null;
      version: string | number;
      vehicle_id: string | null;
    }>(
      `SELECT t.id, t.status, t.planned_start_at, t.planned_end_at, t.version,
              va.vehicle_id
       FROM transport.driver_assignments da
       INNER JOIN transport.trips t ON t.tenant_id = da.tenant_id AND t.id = da.trip_id
       LEFT JOIN transport.vehicle_assignments va
         ON va.tenant_id = t.tenant_id AND va.trip_id = t.id AND va.status = 'ACTIVE'
       WHERE da.tenant_id = $1
         AND da.driver_id = $2
         AND da.status = 'ACTIVE'
         AND t.status IN ('PLANNED', 'CONFIRMED', 'IN_PROGRESS')
       ORDER BY t.planned_start_at ASC
       LIMIT 1`,
      [tenantId, driverId],
    );

    if (tripRes.rows.length === 0) {
      return {
        role: 'DRIVER',
        driverId,
        trip: null,
        stops: [],
        passengers: [],
        policies,
        syncCursor,
        generatedAt: generatedAt.toISOString(),
      };
    }

    const trip = tripRes.rows[0];

    const stopsRes = await runner.query<{
      id: string;
      sequence_no: number;
      stop_type: string;
      status: string;
      planned_arrival_at: Date | null;
      location_snapshot: Record<string, unknown>;
    }>(
      `SELECT id, sequence_no, stop_type, status, planned_arrival_at, location_snapshot
       FROM transport.trip_stops
       WHERE tenant_id = $1 AND trip_id = $2
       ORDER BY sequence_no ASC`,
      [tenantId, trip.id],
    );

    const paxRes = await runner.query<{
      trip_passenger_id: string;
      employee_id: string;
      status: string;
      pickup_stop_id: string;
      dropoff_stop_id: string;
      boarding_state: string | null;
      dropoff_state: string | null;
    }>(
      `SELECT tp.id AS trip_passenger_id,
              tp.employee_id,
              tp.status,
              tp.pickup_stop_id,
              tp.dropoff_stop_id,
              b.state AS boarding_state,
              d.state AS dropoff_state
       FROM transport.trip_passengers tp
       LEFT JOIN transport.boardings b
         ON b.tenant_id = tp.tenant_id AND b.trip_passenger_id = tp.id
       LEFT JOIN transport.dropoffs d
         ON d.tenant_id = tp.tenant_id AND d.trip_passenger_id = tp.id
       WHERE tp.tenant_id = $1 AND tp.trip_id = $2
       ORDER BY tp.created_at ASC`,
      [tenantId, trip.id],
    );

    return {
      role: 'DRIVER',
      driverId,
      trip: {
        id: trip.id,
        status: trip.status,
        plannedStartAt: new Date(trip.planned_start_at).toISOString(),
        plannedEndAt: trip.planned_end_at ? new Date(trip.planned_end_at).toISOString() : undefined,
        version: Number(trip.version),
        vehicleId: trip.vehicle_id ?? undefined,
      },
      stops: stopsRes.rows.map((s) => ({
        id: s.id,
        sequenceNo: Number(s.sequence_no),
        stopType: s.stop_type,
        status: s.status,
        plannedArrivalAt: s.planned_arrival_at
          ? new Date(s.planned_arrival_at).toISOString()
          : undefined,
        locationSnapshot: s.location_snapshot ?? {},
      })),
      passengers: paxRes.rows.map((p) => ({
        tripPassengerId: p.trip_passenger_id,
        employeeId: p.employee_id,
        status: p.status,
        pickupStopId: p.pickup_stop_id,
        dropoffStopId: p.dropoff_stop_id,
        boardingState: p.boarding_state ?? 'WAITING_PICKUP',
        dropoffState: p.dropoff_state ?? 'WAITING_DROPOFF',
      })),
      policies,
      syncCursor,
      generatedAt: generatedAt.toISOString(),
    };
  }

  async loadPassengerOperationPackage(
    tenantId: string,
    employeeId: string,
    syncCursor: string,
    generatedAt: Date,
    client?: PoolClient,
  ): Promise<PassengerOperationPackage> {
    const runner = this.getRunner(client);
    const policies = {
      noShowToleranceSeconds: NO_SHOW_TOLERANCE_SECONDS,
      passengerCancellationCutoffSeconds: PASSENGER_CANCELLATION_CUTOFF_SECONDS,
    };

    const res = await runner.query<{
      trip_id: string;
      trip_status: string;
      planned_start_at: Date;
      trip_passenger_id: string;
      passenger_status: string;
      pickup_stop_id: string;
      pickup_seq: number;
      pickup_eta: Date | null;
      pickup_snapshot: Record<string, unknown>;
      dropoff_stop_id: string;
      dropoff_seq: number;
      dropoff_eta: Date | null;
      dropoff_snapshot: Record<string, unknown>;
      boarding_state: string | null;
      dropoff_state: string | null;
      vehicle_id: string | null;
    }>(
      `SELECT t.id AS trip_id,
              t.status AS trip_status,
              t.planned_start_at,
              tp.id AS trip_passenger_id,
              tp.status AS passenger_status,
              ps.id AS pickup_stop_id,
              ps.sequence_no AS pickup_seq,
              ps.planned_arrival_at AS pickup_eta,
              ps.location_snapshot AS pickup_snapshot,
              ds.id AS dropoff_stop_id,
              ds.sequence_no AS dropoff_seq,
              ds.planned_arrival_at AS dropoff_eta,
              ds.location_snapshot AS dropoff_snapshot,
              b.state AS boarding_state,
              d.state AS dropoff_state,
              va.vehicle_id
       FROM transport.trip_passengers tp
       INNER JOIN transport.trips t ON t.tenant_id = tp.tenant_id AND t.id = tp.trip_id
       INNER JOIN transport.trip_stops ps ON ps.tenant_id = tp.tenant_id AND ps.id = tp.pickup_stop_id
       INNER JOIN transport.trip_stops ds ON ds.tenant_id = tp.tenant_id AND ds.id = tp.dropoff_stop_id
       LEFT JOIN transport.boardings b ON b.tenant_id = tp.tenant_id AND b.trip_passenger_id = tp.id
       LEFT JOIN transport.dropoffs d ON d.tenant_id = tp.tenant_id AND d.trip_passenger_id = tp.id
       LEFT JOIN transport.vehicle_assignments va
         ON va.tenant_id = t.tenant_id AND va.trip_id = t.id AND va.status = 'ACTIVE'
       WHERE tp.tenant_id = $1
         AND tp.employee_id = $2
         AND t.status IN ('PLANNED', 'CONFIRMED', 'IN_PROGRESS')
         AND tp.status NOT IN ('CANCELLED', 'NO_SHOW', 'DROPPED_OFF')
       ORDER BY t.planned_start_at ASC
       LIMIT 1`,
      [tenantId, employeeId],
    );

    if (res.rows.length === 0) {
      return {
        role: 'PASSENGER',
        employeeId,
        operation: null,
        policies,
        syncCursor,
        generatedAt: generatedAt.toISOString(),
      };
    }

    const row = res.rows[0];
    return {
      role: 'PASSENGER',
      employeeId,
      operation: {
        tripId: row.trip_id,
        tripStatus: row.trip_status,
        plannedStartAt: new Date(row.planned_start_at).toISOString(),
        tripPassengerId: row.trip_passenger_id,
        passengerStatus: row.passenger_status,
        pickupStop: {
          id: row.pickup_stop_id,
          sequenceNo: Number(row.pickup_seq),
          plannedArrivalAt: row.pickup_eta ? new Date(row.pickup_eta).toISOString() : undefined,
          locationSnapshot: row.pickup_snapshot ?? {},
        },
        dropoffStop: {
          id: row.dropoff_stop_id,
          sequenceNo: Number(row.dropoff_seq),
          plannedArrivalAt: row.dropoff_eta ? new Date(row.dropoff_eta).toISOString() : undefined,
          locationSnapshot: row.dropoff_snapshot ?? {},
        },
        boardingState: row.boarding_state ?? 'WAITING_PICKUP',
        dropoffState: row.dropoff_state ?? 'WAITING_DROPOFF',
        assignedVehicleId: row.vehicle_id ?? undefined,
      },
      policies,
      syncCursor,
      generatedAt: generatedAt.toISOString(),
    };
  }
}
