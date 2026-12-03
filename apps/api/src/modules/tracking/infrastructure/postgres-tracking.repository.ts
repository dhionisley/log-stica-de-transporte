import { Inject, Injectable } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { POSTGRES_POOL } from '../../../common/database/database.module';
import { TrackingSession, type TrackingSessionProps } from '../domain/tracking-session.entity';
import type {
  CurrentPositionRecord,
  ITrackingRepository,
  OperationalContextCheck,
  PersistedPositionEvent,
} from '../domain/tracking.repository';
import type {
  PositionSource,
  TrackingContextType,
  TrackingSessionStatus,
  TrackingSubjectType,
} from '../domain/tracking.types';

interface SessionRow {
  id: string;
  tenant_id: string;
  subject_type: TrackingSubjectType;
  subject_id: string;
  context_type: TrackingContextType;
  context_id: string;
  vehicle_id: string | null;
  started_at: Date;
  ended_at: Date | null;
  authorization_reason: string;
  status: TrackingSessionStatus;
  created_at: Date;
  updated_at: Date;
}

interface PositionRow {
  id: string;
  tenant_id: string;
  session_id: string;
  position_id: string;
  subject_type: TrackingSubjectType;
  subject_id: string;
  trip_id: string | null;
  work_service_id: string | null;
  vehicle_id: string | null;
  recorded_at_device: Date;
  received_at_server: Date;
  latitude: number;
  longitude: number;
  accuracy_m: number | null;
  speed_mps: number | null;
  heading_deg: number | null;
  operational_context: string;
  device_id: string | null;
  sequence_no: number | null;
  metadata: Record<string, unknown>;
}

interface CurrentPosRow {
  tenant_id: string;
  subject_type: TrackingSubjectType;
  subject_id: string;
  trip_id: string | null;
  vehicle_id: string | null;
  recorded_at_device: Date;
  received_at_server: Date;
  latitude: number;
  longitude: number;
  accuracy_m: number | null;
  speed_mps: number | null;
  heading_deg: number | null;
  source: PositionSource;
}

@Injectable()
export class PostgresTrackingRepository implements ITrackingRepository {
  constructor(
    @Inject(POSTGRES_POOL)
    private readonly pool: Pool,
  ) {}

  private getRunner(client?: PoolClient): Pool | PoolClient {
    return client ?? this.pool;
  }

  async checkOperationalContext(
    contextType: TrackingContextType,
    contextId: string,
    client?: PoolClient,
  ): Promise<OperationalContextCheck> {
    const runner = this.getRunner(client);

    if (contextType === 'TRIP') {
      const res = await runner.query<{ status: string; vehicle_id: string | null }>(
        `SELECT t.status, va.vehicle_id
         FROM transport.trips t
         LEFT JOIN transport.vehicle_assignments va
           ON va.tenant_id = t.tenant_id AND va.trip_id = t.id AND va.status = 'ACTIVE'
         WHERE t.id = $1
         LIMIT 1`,
        [contextId],
      );
      if (res.rows.length === 0) {
        return { exists: false, isActive: false };
      }
      const row = res.rows[0];
      const activeStatuses = new Set(['CONFIRMED', 'IN_PROGRESS']);
      return {
        exists: true,
        isActive: activeStatuses.has(row.status),
        status: row.status,
        assignedVehicleId: row.vehicle_id ?? undefined,
      };
    }

    const res = await runner.query<{ status: string }>(
      `SELECT status FROM service.work_services WHERE id = $1`,
      [contextId],
    );
    if (res.rows.length === 0) {
      return { exists: false, isActive: false };
    }
    const status = res.rows[0].status;
    const activeStatuses = new Set(['ACCEPTED', 'READY_TO_START', 'ACTIVE']);
    return {
      exists: true,
      isActive: activeStatuses.has(status),
      status,
    };
  }

  async saveSession(session: TrackingSession, client?: PoolClient): Promise<void> {
    const runner = this.getRunner(client);
    await runner.query(
      `INSERT INTO tracking.operational_tracking_sessions (
         id, tenant_id, subject_type, subject_id, context_type, context_id,
         vehicle_id, started_at, ended_at, authorization_reason, status, created_at, updated_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
       ON CONFLICT (id) DO UPDATE SET
         ended_at = EXCLUDED.ended_at,
         status = EXCLUDED.status,
         updated_at = EXCLUDED.updated_at`,
      [
        session.id,
        session.tenantId,
        session.subjectType,
        session.subjectId,
        session.contextType,
        session.contextId,
        session.vehicleId ?? null,
        session.startedAt,
        session.endedAt ?? null,
        session.authorizationReason,
        session.status,
        session.createdAt,
        session.updatedAt,
      ],
    );
  }

  async findSessionById(sessionId: string, client?: PoolClient): Promise<TrackingSession | null> {
    const runner = this.getRunner(client);
    const res = await runner.query<SessionRow>(
      `SELECT id, tenant_id, subject_type, subject_id, context_type, context_id,
              vehicle_id, started_at, ended_at, authorization_reason, status, created_at, updated_at
       FROM tracking.operational_tracking_sessions
       WHERE id = $1`,
      [sessionId],
    );
    if (res.rows.length === 0) return null;
    const row = res.rows[0];
    const props: TrackingSessionProps = {
      id: row.id,
      tenantId: row.tenant_id,
      subjectType: row.subject_type,
      subjectId: row.subject_id,
      contextType: row.context_type,
      contextId: row.context_id,
      vehicleId: row.vehicle_id ?? undefined,
      startedAt: new Date(row.started_at),
      endedAt: row.ended_at ? new Date(row.ended_at) : undefined,
      authorizationReason: row.authorization_reason,
      status: row.status,
      createdAt: new Date(row.created_at),
      updatedAt: new Date(row.updated_at),
    };
    return TrackingSession.reconstitute(props);
  }

  async insertPositionEventIdempotent(
    event: PersistedPositionEvent,
    client?: PoolClient,
  ): Promise<boolean> {
    const runner = this.getRunner(client);
    const res = await runner.query(
      `INSERT INTO tracking.position_events (
         id, tenant_id, session_id, position_id, subject_type, subject_id,
         trip_id, work_service_id, vehicle_id, recorded_at_device, received_at_server,
         point, accuracy_m, speed_mps, heading_deg, operational_context, device_id,
         sequence_no, metadata
       ) VALUES (
         $1, $2, $3, $4, $5, $6,
         $7, $8, $9, $10, $11,
         ST_SetSRID(ST_MakePoint($12, $13), 4326)::geography,
         $14, $15, $16, $17, $18,
         $19, $20::jsonb
       )
       ON CONFLICT (tenant_id, position_id) DO NOTHING
       RETURNING id`,
      [
        event.id,
        event.tenantId,
        event.sessionId,
        event.positionId,
        event.subjectType,
        event.subjectId,
        event.tripId ?? null,
        event.workServiceId ?? null,
        event.vehicleId ?? null,
        event.recordedAtDevice,
        event.receivedAtServer,
        event.longitude,
        event.latitude,
        event.accuracyM ?? null,
        event.speedMps ?? null,
        event.headingDeg ?? null,
        event.operationalContext,
        event.deviceId ?? null,
        event.sequenceNo ?? null,
        JSON.stringify(event.metadata),
      ],
    );
    return (res.rowCount ?? 0) > 0;
  }

  async upsertCurrentPosition(record: CurrentPositionRecord, client?: PoolClient): Promise<void> {
    const runner = this.getRunner(client);
    await runner.query(
      `INSERT INTO tracking.current_positions (
         tenant_id, subject_type, subject_id, trip_id, vehicle_id,
         recorded_at_device, received_at_server, point,
         accuracy_m, speed_mps, heading_deg, source
       ) VALUES (
         $1, $2, $3, $4, $5,
         $6, $7, ST_SetSRID(ST_MakePoint($8, $9), 4326)::geography,
         $10, $11, $12, $13
       )
       ON CONFLICT (tenant_id, subject_type, subject_id) DO UPDATE SET
         trip_id = EXCLUDED.trip_id,
         vehicle_id = EXCLUDED.vehicle_id,
         recorded_at_device = EXCLUDED.recorded_at_device,
         received_at_server = EXCLUDED.received_at_server,
         point = EXCLUDED.point,
         accuracy_m = EXCLUDED.accuracy_m,
         speed_mps = EXCLUDED.speed_mps,
         heading_deg = EXCLUDED.heading_deg,
         source = EXCLUDED.source
       WHERE EXCLUDED.recorded_at_device >= tracking.current_positions.recorded_at_device`,
      [
        record.tenantId,
        record.subjectType,
        record.subjectId,
        record.tripId ?? null,
        record.vehicleId ?? null,
        record.recordedAtDevice,
        record.receivedAtServer,
        record.longitude,
        record.latitude,
        record.accuracyM ?? null,
        record.speedMps ?? null,
        record.headingDeg ?? null,
        record.source,
      ],
    );
  }

  async findCurrentPosition(
    subjectType: TrackingSubjectType,
    subjectId: string,
    client?: PoolClient,
  ): Promise<CurrentPositionRecord | null> {
    const runner = this.getRunner(client);
    const res = await runner.query<CurrentPosRow>(
      `SELECT tenant_id, subject_type, subject_id, trip_id, vehicle_id,
              recorded_at_device, received_at_server,
              ST_Y(point::geometry) AS latitude,
              ST_X(point::geometry) AS longitude,
              accuracy_m, speed_mps, heading_deg, source
       FROM tracking.current_positions
       WHERE subject_type = $1 AND subject_id = $2`,
      [subjectType, subjectId],
    );
    if (res.rows.length === 0) return null;
    const r = res.rows[0];
    return {
      tenantId: r.tenant_id,
      subjectType: r.subject_type,
      subjectId: r.subject_id,
      tripId: r.trip_id ?? undefined,
      vehicleId: r.vehicle_id ?? undefined,
      recordedAtDevice: new Date(r.recorded_at_device),
      receivedAtServer: new Date(r.received_at_server),
      latitude: Number(r.latitude),
      longitude: Number(r.longitude),
      accuracyM: r.accuracy_m !== null ? Number(r.accuracy_m) : undefined,
      speedMps: r.speed_mps !== null ? Number(r.speed_mps) : undefined,
      headingDeg: r.heading_deg !== null ? Number(r.heading_deg) : undefined,
      source: r.source,
    };
  }

  async listSessionTrajectory(
    sessionId: string,
    limit: number,
    client?: PoolClient,
  ): Promise<PersistedPositionEvent[]> {
    const runner = this.getRunner(client);
    const res = await runner.query<PositionRow>(
      `SELECT id, tenant_id, session_id, position_id, subject_type, subject_id,
              trip_id, work_service_id, vehicle_id, recorded_at_device, received_at_server,
              ST_Y(point::geometry) AS latitude,
              ST_X(point::geometry) AS longitude,
              accuracy_m, speed_mps, heading_deg, operational_context,
              device_id, sequence_no, metadata
       FROM tracking.position_events
       WHERE session_id = $1
       ORDER BY recorded_at_device ASC
       LIMIT $2`,
      [sessionId, limit],
    );

    return res.rows.map((r) => ({
      id: r.id,
      tenantId: r.tenant_id,
      sessionId: r.session_id,
      positionId: r.position_id,
      subjectType: r.subject_type,
      subjectId: r.subject_id,
      tripId: r.trip_id ?? undefined,
      workServiceId: r.work_service_id ?? undefined,
      vehicleId: r.vehicle_id ?? undefined,
      recordedAtDevice: new Date(r.recorded_at_device),
      receivedAtServer: new Date(r.received_at_server),
      latitude: Number(r.latitude),
      longitude: Number(r.longitude),
      accuracyM: r.accuracy_m !== null ? Number(r.accuracy_m) : undefined,
      speedMps: r.speed_mps !== null ? Number(r.speed_mps) : undefined,
      headingDeg: r.heading_deg !== null ? Number(r.heading_deg) : undefined,
      operationalContext: r.operational_context,
      deviceId: r.device_id ?? undefined,
      sequenceNo: r.sequence_no !== null ? Number(r.sequence_no) : undefined,
      metadata: r.metadata ?? {},
    }));
  }

  async findPassengerAuthorizedVehicle(
    employeeId: string,
    requestedVehicleId?: string,
    client?: PoolClient,
  ): Promise<{ authorized: boolean; tripId?: string; vehicleId?: string }> {
    const runner = this.getRunner(client);
    const res = await runner.query<{ trip_id: string; vehicle_id: string }>(
      `SELECT t.id AS trip_id, va.vehicle_id
       FROM transport.trip_passengers tp
       INNER JOIN transport.trips t ON t.tenant_id = tp.tenant_id AND t.id = tp.trip_id
       INNER JOIN transport.vehicle_assignments va
         ON va.tenant_id = t.tenant_id AND va.trip_id = t.id AND va.status = 'ACTIVE'
       WHERE tp.employee_id = $1
         AND t.status IN ('CONFIRMED', 'IN_PROGRESS')
         AND tp.status NOT IN ('CANCELLED', 'NO_SHOW', 'DROPPED_OFF')
       ORDER BY t.planned_start_at ASC`,
      [employeeId],
    );

    if (res.rows.length === 0) {
      return { authorized: false };
    }

    if (requestedVehicleId) {
      const match = res.rows.find((r) => r.vehicle_id === requestedVehicleId);
      if (!match) {
        return { authorized: false };
      }
      return { authorized: true, tripId: match.trip_id, vehicleId: match.vehicle_id };
    }

    return { authorized: true, tripId: res.rows[0].trip_id, vehicleId: res.rows[0].vehicle_id };
  }
}
