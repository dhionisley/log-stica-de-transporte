import { Inject, Injectable } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { POSTGRES_POOL } from '../../../common/database/database.module';
import { WorkService, type WorkServiceProps } from '../domain/work-service.entity';
import type { GeofenceEscalationPolicyConfig } from '../domain/service-geofence.policy';
import type {
  IServiceGeofenceRepository,
  ServiceAttendanceRecord,
  ServiceGeofenceEventRecord,
} from '../domain/service-geofence.repository';
import {
  type GeofenceEscalationLevel,
  type GeofenceEventType,
  type GeofenceState,
  type WorkServiceStatus,
  WorkServiceDomainError,
} from '../domain/work-service.types';

interface WorkServiceGeofenceRow {
  id: string;
  tenant_id: string;
  client_company_id: string;
  employee_id: string;
  location_id: string;
  starts_at: Date;
  ends_at: Date;
  acceptance_deadline: Date;
  status: WorkServiceStatus;
  geofence_state: GeofenceState;
  actual_start_at: Date | null;
  actual_end_at: Date | null;
  created_by: string | null;
  version: string | number;
  created_at: Date;
  updated_at: Date;
}

interface GeofenceEventRow {
  id: string;
  tenant_id: string;
  work_service_id: string;
  employee_id: string;
  event_type: GeofenceEventType;
  recorded_at_device: Date;
  received_at_server: Date;
  latitude: number;
  longitude: number;
  accuracy_m: number | null;
  transport_delay_evidence_trip_id: string | null;
  escalation_level: GeofenceEscalationLevel;
  blame_assigned: boolean;
  reason: string | null;
  metadata: Record<string, unknown>;
}

@Injectable()
export class PostgresServiceGeofenceRepository implements IServiceGeofenceRepository {
  constructor(
    @Inject(POSTGRES_POOL)
    private readonly pool: Pool,
  ) {}

  private getRunner(client?: PoolClient): Pool | PoolClient {
    return client ?? this.pool;
  }

  async findWorkServiceWithGeofence(
    workServiceId: string,
    client?: PoolClient,
  ): Promise<WorkService | null> {
    const runner = this.getRunner(client);
    const res = await runner.query<WorkServiceGeofenceRow>(
      `SELECT id, tenant_id, client_company_id, employee_id, location_id,
              starts_at, ends_at, acceptance_deadline, status, geofence_state,
              actual_start_at, actual_end_at, created_by, version, created_at, updated_at
       FROM service.work_services
       WHERE id = $1`,
      [workServiceId],
    );
    if (res.rows.length === 0) return null;
    const r = res.rows[0];
    const props: WorkServiceProps = {
      id: r.id,
      tenantId: r.tenant_id,
      clientCompanyId: r.client_company_id,
      employeeId: r.employee_id,
      locationId: r.location_id,
      startsAt: new Date(r.starts_at),
      endsAt: new Date(r.ends_at),
      acceptanceDeadline: new Date(r.acceptance_deadline),
      status: r.status,
      geofenceState: r.geofence_state,
      actualStartAt: r.actual_start_at ? new Date(r.actual_start_at) : undefined,
      actualEndAt: r.actual_end_at ? new Date(r.actual_end_at) : undefined,
      createdBy: r.created_by ?? undefined,
      version: Number(r.version),
      createdAt: new Date(r.created_at),
      updatedAt: new Date(r.updated_at),
    };
    return WorkService.reconstitute(props);
  }

  async updateWorkServiceExecution(service: WorkService, client?: PoolClient): Promise<void> {
    const runner = this.getRunner(client);
    const res = await runner.query(
      `UPDATE service.work_services SET
         status = $1,
         geofence_state = $2,
         actual_start_at = $3,
         actual_end_at = $4,
         version = version + 1,
         updated_at = $5
       WHERE id = $6 AND tenant_id = $7 AND version = $8
       RETURNING version`,
      [
        service.status,
        service.geofenceState,
        service.actualStartAt ?? null,
        service.actualEndAt ?? null,
        service.updatedAt,
        service.id,
        service.tenantId,
        service.version,
      ],
    );

    if (res.rowCount === 0) {
      throw new WorkServiceDomainError(
        `WorkService optimistic lock conflict for id ${service.id}`,
        'OPTIMISTIC_LOCK_CONFLICT',
      );
    }
  }

  async isPointInsideServiceLocation(
    locationId: string,
    latitude: number,
    longitude: number,
    client?: PoolClient,
  ): Promise<boolean> {
    const runner = this.getRunner(client);
    const res = await runner.query<{ is_inside: boolean }>(
      `SELECT
         CASE
           WHEN geofence IS NOT NULL THEN ST_Covers(geofence::geometry, ST_SetSRID(ST_MakePoint($2, $3), 4326))
           WHEN geofence_radius_meters IS NOT NULL THEN ST_DWithin(point, ST_SetSRID(ST_MakePoint($2, $3), 4326)::geography, geofence_radius_meters)
           ELSE ST_DWithin(point, ST_SetSRID(ST_MakePoint($2, $3), 4326)::geography, 100)
         END AS is_inside
       FROM service.service_locations
       WHERE id = $1`,
      [locationId, longitude, latitude],
    );
    if (res.rows.length === 0) {
      return false;
    }
    return Boolean(res.rows[0].is_inside);
  }

  async upsertAttendance(record: ServiceAttendanceRecord, client?: PoolClient): Promise<void> {
    const runner = this.getRunner(client);
    await runner.query(
      `INSERT INTO service.service_attendance (
         id, tenant_id, work_service_id,
         started_at_device, started_at_server,
         completed_at_device, completed_at_server,
         start_location, completion_location,
         transport_delay_evidence_trip_id, admin_exception_reason, status, updated_at
       ) VALUES (
         $1, $2, $3,
         $4, $5,
         $6, $7,
         CASE WHEN $8::double precision IS NOT NULL AND $9::double precision IS NOT NULL
           THEN ST_SetSRID(ST_MakePoint($8::double precision, $9::double precision), 4326)::geography
           ELSE NULL END,
         CASE WHEN $10::double precision IS NOT NULL AND $11::double precision IS NOT NULL
           THEN ST_SetSRID(ST_MakePoint($10::double precision, $11::double precision), 4326)::geography
           ELSE NULL END,
         $12, $13, $14, now()
       )
       ON CONFLICT (tenant_id, work_service_id) DO UPDATE SET
         completed_at_device = COALESCE(EXCLUDED.completed_at_device, service.service_attendance.completed_at_device),
         completed_at_server = COALESCE(EXCLUDED.completed_at_server, service.service_attendance.completed_at_server),
         completion_location = COALESCE(EXCLUDED.completion_location, service.service_attendance.completion_location),
         transport_delay_evidence_trip_id = COALESCE(EXCLUDED.transport_delay_evidence_trip_id, service.service_attendance.transport_delay_evidence_trip_id),
         admin_exception_reason = COALESCE(EXCLUDED.admin_exception_reason, service.service_attendance.admin_exception_reason),
         status = EXCLUDED.status,
         version = service.service_attendance.version + 1,
         updated_at = now()`,
      [
        record.id,
        record.tenantId,
        record.workServiceId,
        record.startedAtDevice ?? null,
        record.startedAtServer ?? null,
        record.completedAtDevice ?? null,
        record.completedAtServer ?? null,
        record.startLng ?? null,
        record.startLat ?? null,
        record.completionLng ?? null,
        record.completionLat ?? null,
        record.transportDelayEvidenceTripId ?? null,
        record.adminExceptionReason ?? null,
        record.status,
      ],
    );
  }

  async appendGeofenceEvent(event: ServiceGeofenceEventRecord, client?: PoolClient): Promise<void> {
    const runner = this.getRunner(client);
    await runner.query(
      `INSERT INTO service.geofence_events (
         id, tenant_id, work_service_id, employee_id, event_type,
         recorded_at_device, received_at_server, location, accuracy_m,
         transport_delay_evidence_trip_id, escalation_level, blame_assigned,
         reason, metadata
       ) VALUES (
         $1, $2, $3, $4, $5,
         $6, $7, ST_SetSRID(ST_MakePoint($8, $9), 4326)::geography, $10,
         $11, $12, $13, $14, $15::jsonb
       )`,
      [
        event.id,
        event.tenantId,
        event.workServiceId,
        event.employeeId,
        event.eventType,
        event.recordedAtDevice,
        event.receivedAtServer,
        event.longitude,
        event.latitude,
        event.accuracyM ?? null,
        event.transportDelayEvidenceTripId ?? null,
        event.escalationLevel,
        false,
        event.reason ?? null,
        JSON.stringify(event.metadata),
      ],
    );
  }

  async listGeofenceEvents(
    workServiceId: string,
    client?: PoolClient,
  ): Promise<ServiceGeofenceEventRecord[]> {
    const runner = this.getRunner(client);
    const res = await runner.query<GeofenceEventRow>(
      `SELECT id, tenant_id, work_service_id, employee_id, event_type,
              recorded_at_device, received_at_server,
              ST_Y(location::geometry) AS latitude,
              ST_X(location::geometry) AS longitude,
              accuracy_m, transport_delay_evidence_trip_id,
              escalation_level, blame_assigned, reason, metadata
       FROM service.geofence_events
       WHERE work_service_id = $1
       ORDER BY recorded_at_device ASC`,
      [workServiceId],
    );

    return res.rows.map((r) => ({
      id: r.id,
      tenantId: r.tenant_id,
      workServiceId: r.work_service_id,
      employeeId: r.employee_id,
      eventType: r.event_type,
      recordedAtDevice: new Date(r.recorded_at_device),
      receivedAtServer: new Date(r.received_at_server),
      latitude: Number(r.latitude),
      longitude: Number(r.longitude),
      accuracyM: r.accuracy_m !== null ? Number(r.accuracy_m) : undefined,
      transportDelayEvidenceTripId: r.transport_delay_evidence_trip_id ?? undefined,
      escalationLevel: r.escalation_level,
      blameAssigned: false,
      reason: r.reason ?? undefined,
      metadata: r.metadata ?? {},
    }));
  }

  async findEscalationPolicy(
    clientCompanyId: string,
    client?: PoolClient,
  ): Promise<GeofenceEscalationPolicyConfig | null> {
    const runner = this.getRunner(client);
    const res = await runner.query<{
      notify_after_seconds: number;
      escalate_after_seconds: number;
      notify_supervisor: boolean;
      notify_client_company: boolean;
    }>(
      `SELECT notify_after_seconds, escalate_after_seconds, notify_supervisor, notify_client_company
       FROM service.geofence_escalation_policies
       WHERE client_company_id = $1`,
      [clientCompanyId],
    );
    if (res.rows.length === 0) return null;
    const r = res.rows[0];
    return {
      notifyAfterSeconds: Number(r.notify_after_seconds),
      escalateAfterSeconds: Number(r.escalate_after_seconds),
      notifySupervisor: Boolean(r.notify_supervisor),
      notifyClientCompany: Boolean(r.notify_client_company),
      autoBlameProhibited: true,
    };
  }

  async upsertEscalationPolicy(
    tenantId: string,
    clientCompanyId: string,
    policy: GeofenceEscalationPolicyConfig,
    now: Date,
    client?: PoolClient,
  ): Promise<GeofenceEscalationPolicyConfig> {
    const runner = this.getRunner(client);
    await runner.query(
      `INSERT INTO service.geofence_escalation_policies (
         tenant_id, client_company_id, notify_after_seconds, escalate_after_seconds,
         notify_supervisor, notify_client_company, auto_blame_prohibited, updated_at
       ) VALUES ($1, $2, $3, $4, $5, $6, true, $7)
       ON CONFLICT (tenant_id, client_company_id) DO UPDATE SET
         notify_after_seconds = EXCLUDED.notify_after_seconds,
         escalate_after_seconds = EXCLUDED.escalate_after_seconds,
         notify_supervisor = EXCLUDED.notify_supervisor,
         notify_client_company = EXCLUDED.notify_client_company,
         updated_at = EXCLUDED.updated_at`,
      [
        tenantId,
        clientCompanyId,
        policy.notifyAfterSeconds,
        policy.escalateAfterSeconds,
        policy.notifySupervisor,
        policy.notifyClientCompany,
        now,
      ],
    );
    return { ...policy, autoBlameProhibited: true };
  }
}
