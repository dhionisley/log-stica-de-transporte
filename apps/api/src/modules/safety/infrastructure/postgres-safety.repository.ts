import { Inject, Injectable } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { POSTGRES_POOL } from '../../../common/database/database.module';
import { Occurrence, type OccurrenceProps } from '../domain/occurrence.entity';
import { EmergencySos, type EmergencySosProps } from '../domain/emergency-sos.entity';
import type {
  EmergencyActionRecord,
  EmergencyPassengerSnapshotRecord,
  ISafetyRepository,
  OccurrenceActionRecord,
} from '../domain/safety.repository';
import {
  type EmergencyInitiatorType,
  type EmergencyStatus,
  type OccurrenceCategory,
  type OccurrenceSeverity,
  type OccurrenceStatus,
  SafetyDomainError,
} from '../domain/safety.types';

interface OccurrenceRow {
  id: string;
  tenant_id: string;
  trip_id: string | null;
  vehicle_id: string | null;
  driver_id: string | null;
  employee_id: string | null;
  category: OccurrenceCategory;
  severity: OccurrenceSeverity;
  status: OccurrenceStatus;
  description: string;
  latitude: number | null;
  longitude: number | null;
  occurred_at: Date;
  opened_by: string | null;
  version: string | number;
}

interface EmergencyRow {
  id: string;
  tenant_id: string;
  client_event_id: string;
  initiator_type: EmergencyInitiatorType;
  initiator_id: string;
  trip_id: string | null;
  work_service_id: string | null;
  vehicle_id: string | null;
  driver_id: string | null;
  status: EmergencyStatus;
  priority: 'CRITICAL';
  activated_at: Date;
  latitude: number | null;
  longitude: number | null;
  resolved_at: Date | null;
  resolution_note: string | null;
  closed_at: Date | null;
  version: string | number;
}

@Injectable()
export class PostgresSafetyRepository implements ISafetyRepository {
  constructor(
    @Inject(POSTGRES_POOL)
    private readonly pool: Pool,
  ) {}

  private getRunner(client?: PoolClient): Pool | PoolClient {
    return client ?? this.pool;
  }

  async saveOccurrence(occurrence: Occurrence, client?: PoolClient): Promise<void> {
    const runner = this.getRunner(client);
    const existing = await runner.query<{ version: string | number }>(
      `SELECT version FROM safety.occurrences WHERE id = $1`,
      [occurrence.id],
    );

    if (existing.rows.length === 0) {
      await runner.query(
        `INSERT INTO safety.occurrences (
           id, tenant_id, trip_id, vehicle_id, driver_id, employee_id,
           category, severity, status, description, location, occurred_at, opened_by, version
         ) VALUES (
           $1, $2, $3, $4, $5, $6,
           $7, $8, $9, $10,
           CASE WHEN $11::double precision IS NOT NULL AND $12::double precision IS NOT NULL
             THEN ST_SetSRID(ST_MakePoint($11::double precision, $12::double precision), 4326)::geography
             ELSE NULL END,
           $13, $14, $15
         )`,
        [
          occurrence.id,
          occurrence.tenantId,
          occurrence.tripId ?? null,
          occurrence.vehicleId ?? null,
          occurrence.driverId ?? null,
          occurrence.employeeId ?? null,
          occurrence.category,
          occurrence.severity,
          occurrence.status,
          occurrence.description,
          occurrence.longitude ?? null,
          occurrence.latitude ?? null,
          occurrence.occurredAt,
          occurrence.openedBy ?? null,
          occurrence.version,
        ],
      );
    } else {
      const res = await runner.query(
        `UPDATE safety.occurrences SET
           status = $1,
           version = version + 1
         WHERE id = $2 AND tenant_id = $3 AND version = $4
         RETURNING version`,
        [occurrence.status, occurrence.id, occurrence.tenantId, occurrence.version],
      );
      if (res.rowCount === 0) {
        throw new SafetyDomainError(
          `Optimistic lock conflict updating occurrence ${occurrence.id}`,
          'OPTIMISTIC_LOCK_CONFLICT',
        );
      }
    }
  }

  async findOccurrenceById(id: string, client?: PoolClient): Promise<Occurrence | null> {
    const runner = this.getRunner(client);
    const res = await runner.query<OccurrenceRow>(
      `SELECT id, tenant_id, trip_id, vehicle_id, driver_id, employee_id,
              category, severity, status, description,
              ST_Y(location::geometry) AS latitude,
              ST_X(location::geometry) AS longitude,
              occurred_at, opened_by, version
       FROM safety.occurrences
       WHERE id = $1`,
      [id],
    );
    if (res.rows.length === 0) return null;
    return this.mapOccurrence(res.rows[0]);
  }

  async listOccurrences(status?: OccurrenceStatus, client?: PoolClient): Promise<Occurrence[]> {
    const runner = this.getRunner(client);
    const res = status
      ? await runner.query<OccurrenceRow>(
          `SELECT id, tenant_id, trip_id, vehicle_id, driver_id, employee_id,
                  category, severity, status, description,
                  ST_Y(location::geometry) AS latitude,
                  ST_X(location::geometry) AS longitude,
                  occurred_at, opened_by, version
           FROM safety.occurrences
           WHERE status = $1
           ORDER BY occurred_at DESC`,
          [status],
        )
      : await runner.query<OccurrenceRow>(
          `SELECT id, tenant_id, trip_id, vehicle_id, driver_id, employee_id,
                  category, severity, status, description,
                  ST_Y(location::geometry) AS latitude,
                  ST_X(location::geometry) AS longitude,
                  occurred_at, opened_by, version
           FROM safety.occurrences
           ORDER BY occurred_at DESC`,
        );

    return res.rows.map((r) => this.mapOccurrence(r));
  }

  async appendOccurrenceAction(action: OccurrenceActionRecord, client?: PoolClient): Promise<void> {
    const runner = this.getRunner(client);
    await runner.query(
      `INSERT INTO safety.occurrence_actions (
         id, tenant_id, occurrence_id, action_type, actor_id, notes, occurred_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        action.id,
        action.tenantId,
        action.occurrenceId,
        action.actionType,
        action.actorId ?? null,
        action.notes ?? null,
        action.occurredAt,
      ],
    );
  }

  async listOccurrenceActions(
    occurrenceId: string,
    client?: PoolClient,
  ): Promise<OccurrenceActionRecord[]> {
    const runner = this.getRunner(client);
    const res = await runner.query<{
      id: string;
      tenant_id: string;
      occurrence_id: string;
      action_type: string;
      actor_id: string | null;
      notes: string | null;
      occurred_at: Date;
    }>(
      `SELECT id, tenant_id, occurrence_id, action_type, actor_id, notes, occurred_at
       FROM safety.occurrence_actions
       WHERE occurrence_id = $1
       ORDER BY occurred_at ASC`,
      [occurrenceId],
    );

    return res.rows.map((r) => ({
      id: r.id,
      tenantId: r.tenant_id,
      occurrenceId: r.occurrence_id,
      actionType: r.action_type,
      actorId: r.actor_id ?? undefined,
      notes: r.notes ?? undefined,
      occurredAt: new Date(r.occurred_at),
    }));
  }

  async findEmergencyByClientEventId(
    clientEventId: string,
    client?: PoolClient,
  ): Promise<EmergencySos | null> {
    const runner = this.getRunner(client);
    const res = await runner.query<EmergencyRow>(
      `SELECT id, tenant_id, client_event_id, initiator_type, initiator_id,
              trip_id, work_service_id, vehicle_id, driver_id,
              status, priority, activated_at,
              ST_Y(activation_location::geometry) AS latitude,
              ST_X(activation_location::geometry) AS longitude,
              resolved_at, resolution_note, closed_at, version
       FROM safety.emergencies
       WHERE client_event_id = $1`,
      [clientEventId],
    );
    if (res.rows.length === 0) return null;
    return this.mapEmergency(res.rows[0]);
  }

  async findEmergencyById(id: string, client?: PoolClient): Promise<EmergencySos | null> {
    const runner = this.getRunner(client);
    const res = await runner.query<EmergencyRow>(
      `SELECT id, tenant_id, client_event_id, initiator_type, initiator_id,
              trip_id, work_service_id, vehicle_id, driver_id,
              status, priority, activated_at,
              ST_Y(activation_location::geometry) AS latitude,
              ST_X(activation_location::geometry) AS longitude,
              resolved_at, resolution_note, closed_at, version
       FROM safety.emergencies
       WHERE id = $1`,
      [id],
    );
    if (res.rows.length === 0) return null;
    return this.mapEmergency(res.rows[0]);
  }

  async saveEmergency(emergency: EmergencySos, client?: PoolClient): Promise<void> {
    const runner = this.getRunner(client);
    const existing = await runner.query<{ version: string | number }>(
      `SELECT version FROM safety.emergencies WHERE id = $1`,
      [emergency.id],
    );

    if (existing.rows.length === 0) {
      await runner.query(
        `INSERT INTO safety.emergencies (
           id, tenant_id, client_event_id, initiator_type, initiator_id,
           trip_id, work_service_id, vehicle_id, driver_id,
           status, priority, activated_at, activation_location,
           resolved_at, resolution_note, closed_at, version
         ) VALUES (
           $1, $2, $3, $4, $5,
           $6, $7, $8, $9,
           $10, $11, $12,
           CASE WHEN $13::double precision IS NOT NULL AND $14::double precision IS NOT NULL
             THEN ST_SetSRID(ST_MakePoint($13::double precision, $14::double precision), 4326)::geography
             ELSE NULL END,
           $15, $16, $17, $18
         )`,
        [
          emergency.id,
          emergency.tenantId,
          emergency.clientEventId,
          emergency.initiatorType,
          emergency.initiatorId,
          emergency.tripId ?? null,
          emergency.workServiceId ?? null,
          emergency.vehicleId ?? null,
          emergency.driverId ?? null,
          emergency.status,
          emergency.priority,
          emergency.activatedAt,
          emergency.longitude ?? null,
          emergency.latitude ?? null,
          emergency.resolvedAt ?? null,
          emergency.resolutionNote ?? null,
          emergency.closedAt ?? null,
          emergency.version,
        ],
      );
    } else {
      const res = await runner.query(
        `UPDATE safety.emergencies SET
           status = $1,
           resolved_at = $2,
           resolution_note = $3,
           closed_at = $4,
           version = version + 1
         WHERE id = $5 AND tenant_id = $6 AND version = $7
         RETURNING version`,
        [
          emergency.status,
          emergency.resolvedAt ?? null,
          emergency.resolutionNote ?? null,
          emergency.closedAt ?? null,
          emergency.id,
          emergency.tenantId,
          emergency.version,
        ],
      );
      if (res.rowCount === 0) {
        throw new SafetyDomainError(
          `Optimistic lock conflict updating emergency ${emergency.id}`,
          'OPTIMISTIC_LOCK_CONFLICT',
        );
      }
    }
  }

  async snapshotOnboardPassengers(
    tenantId: string,
    emergencyId: string,
    tripId: string,
    client?: PoolClient,
  ): Promise<EmergencyPassengerSnapshotRecord[]> {
    const runner = this.getRunner(client);
    const paxRes = await runner.query<{ id: string; employee_id: string }>(
      `SELECT id, employee_id
       FROM transport.trip_passengers
       WHERE trip_id = $1 AND status IN ('ONBOARD', 'WAITING_DROPOFF', 'EXPECTED', 'WAITING_PICKUP')`,
      [tripId],
    );

    for (const p of paxRes.rows) {
      await runner.query(
        `INSERT INTO safety.emergency_passenger_snapshot (
           tenant_id, emergency_id, trip_passenger_id, employee_id
         ) VALUES ($1, $2, $3, $4)
         ON CONFLICT DO NOTHING`,
        [tenantId, emergencyId, p.id, p.employee_id],
      );
    }

    return paxRes.rows.map((p) => ({
      tripPassengerId: p.id,
      employeeId: p.employee_id,
    }));
  }

  async listEmergencyPassengerSnapshots(
    emergencyId: string,
    client?: PoolClient,
  ): Promise<EmergencyPassengerSnapshotRecord[]> {
    const runner = this.getRunner(client);
    const res = await runner.query<{ trip_passenger_id: string; employee_id: string }>(
      `SELECT trip_passenger_id, employee_id
       FROM safety.emergency_passenger_snapshot
       WHERE emergency_id = $1`,
      [emergencyId],
    );
    return res.rows.map((r) => ({
      tripPassengerId: r.trip_passenger_id,
      employeeId: r.employee_id,
    }));
  }

  async findActiveDriverForTrip(tripId: string, client?: PoolClient): Promise<string | null> {
    const runner = this.getRunner(client);
    const res = await runner.query<{ driver_id: string }>(
      `SELECT driver_id
       FROM transport.driver_assignments
       WHERE trip_id = $1 AND status = 'ACTIVE'
       LIMIT 1`,
      [tripId],
    );
    return res.rows.length > 0 ? res.rows[0].driver_id : null;
  }

  async appendEmergencyAction(action: EmergencyActionRecord, client?: PoolClient): Promise<void> {
    const runner = this.getRunner(client);
    await runner.query(
      `INSERT INTO safety.emergency_actions (
         id, tenant_id, emergency_id, action_type, actor_id, notes, occurred_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        action.id,
        action.tenantId,
        action.emergencyId,
        action.actionType,
        action.actorId ?? null,
        action.notes ?? null,
        action.occurredAt,
      ],
    );
  }

  async listEmergencyActions(
    emergencyId: string,
    client?: PoolClient,
  ): Promise<EmergencyActionRecord[]> {
    const runner = this.getRunner(client);
    const res = await runner.query<{
      id: string;
      tenant_id: string;
      emergency_id: string;
      action_type: string;
      actor_id: string | null;
      notes: string | null;
      occurred_at: Date;
    }>(
      `SELECT id, tenant_id, emergency_id, action_type, actor_id, notes, occurred_at
       FROM safety.emergency_actions
       WHERE emergency_id = $1
       ORDER BY occurred_at ASC`,
      [emergencyId],
    );
    return res.rows.map((r) => ({
      id: r.id,
      tenantId: r.tenant_id,
      emergencyId: r.emergency_id,
      actionType: r.action_type,
      actorId: r.actor_id ?? undefined,
      notes: r.notes ?? undefined,
      occurredAt: new Date(r.occurred_at),
    }));
  }

  private mapOccurrence(r: OccurrenceRow): Occurrence {
    const props: OccurrenceProps = {
      id: r.id,
      tenantId: r.tenant_id,
      tripId: r.trip_id ?? undefined,
      vehicleId: r.vehicle_id ?? undefined,
      driverId: r.driver_id ?? undefined,
      employeeId: r.employee_id ?? undefined,
      category: r.category,
      severity: r.severity,
      status: r.status,
      description: r.description,
      latitude: r.latitude !== null ? Number(r.latitude) : undefined,
      longitude: r.longitude !== null ? Number(r.longitude) : undefined,
      occurredAt: new Date(r.occurred_at),
      openedBy: r.opened_by ?? undefined,
      version: Number(r.version),
    };
    return Occurrence.reconstitute(props);
  }

  private mapEmergency(r: EmergencyRow): EmergencySos {
    const props: EmergencySosProps = {
      id: r.id,
      tenantId: r.tenant_id,
      clientEventId: r.client_event_id,
      initiatorType: r.initiator_type,
      initiatorId: r.initiator_id,
      tripId: r.trip_id ?? undefined,
      workServiceId: r.work_service_id ?? undefined,
      vehicleId: r.vehicle_id ?? undefined,
      driverId: r.driver_id ?? undefined,
      status: r.status,
      priority: r.priority,
      activatedAt: new Date(r.activated_at),
      latitude: r.latitude !== null ? Number(r.latitude) : undefined,
      longitude: r.longitude !== null ? Number(r.longitude) : undefined,
      resolvedAt: r.resolved_at ? new Date(r.resolved_at) : undefined,
      resolutionNote: r.resolution_note ?? undefined,
      closedAt: r.closed_at ? new Date(r.closed_at) : undefined,
      version: Number(r.version),
    };
    return EmergencySos.reconstitute(props);
  }
}
