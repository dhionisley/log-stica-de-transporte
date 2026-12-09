import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { POSTGRES_POOL } from '../../../common/database/database.module';
import { PostgresOutboxRepository } from '../../outbox/infrastructure/postgres-outbox.repository';
import { Occurrence } from '../domain/occurrence.entity';
import { EmergencySos } from '../domain/emergency-sos.entity';
import {
  SAFETY_REPOSITORY_TOKEN,
  type EmergencyActionRecord,
  type EmergencyPassengerSnapshotRecord,
  type ISafetyRepository,
  type OccurrenceActionRecord,
} from '../domain/safety.repository';
import {
  type EmergencyInitiatorType,
  type EmergencyStatus,
  type OccurrenceCategory,
  type OccurrenceSeverity,
  type OccurrenceStatus,
  SafetyDomainError,
} from '../domain/safety.types';

export interface OccurrenceDto {
  id: string;
  tripId?: string;
  vehicleId?: string;
  category: OccurrenceCategory;
  severity: OccurrenceSeverity;
  status: OccurrenceStatus;
  description: string;
  occurredAt: string;
  actions: OccurrenceActionRecord[];
  version: number;
}

export interface EmergencySosDto {
  id: string;
  clientEventId: string;
  initiatorType: EmergencyInitiatorType;
  initiatorId: string;
  tripId?: string;
  vehicleId?: string;
  driverId?: string;
  status: EmergencyStatus;
  priority: 'CRITICAL';
  activatedAt: string;
  resolvedAt?: string;
  resolutionNote?: string;
  closedAt?: string;
  deduplicated: boolean;
  driverNotified: boolean;
  notifiedDriverId?: string;
  passengerSnapshot: EmergencyPassengerSnapshotRecord[];
  actions: EmergencyActionRecord[];
  version: number;
}

function toUuidOrNull(val?: string | null): string | null {
  if (!val) return null;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val) ? val : null;
}

@Injectable()
export class SafetyManagementService {
  constructor(
    @Inject(POSTGRES_POOL)
    private readonly pool: Pool,
    @Inject(SAFETY_REPOSITORY_TOKEN)
    private readonly repository: ISafetyRepository,
    private readonly outboxRepository: PostgresOutboxRepository,
  ) {}

  private async withTenantTransaction<T>(
    tenantId: string,
    operation: (client: PoolClient) => Promise<T>,
  ): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId]);
      const result = await operation(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async openOccurrence(
    tenantId: string,
    input: {
      tripId?: string;
      vehicleId?: string;
      driverId?: string;
      employeeId?: string;
      category: OccurrenceCategory;
      severity: OccurrenceSeverity;
      description: string;
      latitude?: number;
      longitude?: number;
    },
    actorId = 'system',
    now: Date = new Date(),
  ): Promise<OccurrenceDto> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const actorUuid = toUuidOrNull(actorId) ?? undefined;
      const occ = Occurrence.open({
        tenantId,
        ...input,
        openedBy: actorUuid,
        now,
      });

      await this.repository.saveOccurrence(occ, client);
      await this.repository.appendOccurrenceAction(
        {
          id: randomUUID(),
          tenantId,
          occurrenceId: occ.id,
          actionType: 'OPENED',
          actorId: actorUuid,
          notes: occ.description,
          occurredAt: now,
        },
        client,
      );

      await this.outboxRepository.append(client, {
        eventId: randomUUID(),
        tenantId,
        aggregateType: 'Occurrence',
        aggregateId: occ.id,
        aggregateVersion: 1,
        schemaVersion: 1,
        occurredAt: now,
        eventType: 'OccurrenceOpened',
        payload: {
          occurrenceId: occ.id,
          category: occ.category,
          severity: occ.severity,
          tripId: occ.tripId ?? null,
        },
      });

      await client.query(
        `INSERT INTO audit.audit_records (
           tenant_id, actor_type, actor_id, action, resource_type, resource_id, after_state
         ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
        [
          tenantId,
          actorUuid ? 'USER' : 'SYSTEM',
          actorUuid ?? null,
          'OCCURRENCE_OPENED',
          'Occurrence',
          occ.id,
          JSON.stringify({ category: occ.category, severity: occ.severity, status: occ.status }),
        ],
      );

      const actions = await this.repository.listOccurrenceActions(occ.id, client);
      return this.toOccurrenceDto(occ, actions);
    });
  }

  async transitionOccurrence(
    tenantId: string,
    occurrenceId: string,
    action: 'ACKNOWLEDGE' | 'RESOLVE' | 'CLOSE',
    notes?: string,
    actorId = 'system',
    now: Date = new Date(),
  ): Promise<OccurrenceDto> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const occ = await this.repository.findOccurrenceById(occurrenceId, client);
      if (!occ) {
        throw new SafetyDomainError(`Occurrence not found: ${occurrenceId}`, 'OCCURRENCE_NOT_FOUND');
      }

      if (action === 'ACKNOWLEDGE') {
        occ.acknowledge();
      } else if (action === 'RESOLVE') {
        occ.resolve();
      } else {
        occ.close();
      }

      const actorUuid = toUuidOrNull(actorId) ?? undefined;
      await this.repository.saveOccurrence(occ, client);
      const saved = (await this.repository.findOccurrenceById(occurrenceId, client)) ?? occ;

      await this.repository.appendOccurrenceAction(
        {
          id: randomUUID(),
          tenantId,
          occurrenceId: saved.id,
          actionType: action,
          actorId: actorUuid,
          notes,
          occurredAt: now,
        },
        client,
      );

      const actions = await this.repository.listOccurrenceActions(saved.id, client);
      return this.toOccurrenceDto(saved, actions);
    });
  }

  async getOccurrence(tenantId: string, occurrenceId: string): Promise<OccurrenceDto> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const occ = await this.repository.findOccurrenceById(occurrenceId, client);
      if (!occ) {
        throw new SafetyDomainError(`Occurrence not found: ${occurrenceId}`, 'OCCURRENCE_NOT_FOUND');
      }
      const actions = await this.repository.listOccurrenceActions(occ.id, client);
      return this.toOccurrenceDto(occ, actions);
    });
  }

  async listOccurrences(tenantId: string, status?: OccurrenceStatus): Promise<OccurrenceDto[]> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const items = await this.repository.listOccurrences(status, client);
      return items.map((o) => this.toOccurrenceDto(o, []));
    });
  }

  /**
   * Acionamento prioritário e idempotente de SOS (Driver / Passenger / Operator).
   * - Captura snapshot dos passageiros a bordo quando há tripId;
   * - Notifica imediatamente o motorista atribuído quando acionado por PASSENGER dentro de viagem ativa;
   * - Retorna rapidamente após persistência durável (sem esperar entrega externa de notificações).
   */
  async triggerSos(
    tenantId: string,
    input: {
      clientEventId: string;
      initiatorType: EmergencyInitiatorType;
      initiatorId: string;
      tripId?: string;
      workServiceId?: string;
      vehicleId?: string;
      driverId?: string;
      latitude?: number;
      longitude?: number;
      notes?: string;
    },
    now: Date = new Date(),
  ): Promise<EmergencySosDto> {
    return this.withTenantTransaction(tenantId, async (client) => {
      // Serializa bursts concorrentes com o mesmo (tenantId, clientEventId) evitando TOCTOU na unique constraint
      await client.query(`SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))`, [
        tenantId,
        `sos:${input.clientEventId}`,
      ]);

      const existing = await this.repository.findEmergencyByClientEventId(
        input.clientEventId,
        client,
      );
      if (existing) {
        const snapshot = await this.repository.listEmergencyPassengerSnapshots(existing.id, client);
        const actions = await this.repository.listEmergencyActions(existing.id, client);
        const driverNotified =
          existing.initiatorType === 'PASSENGER' && Boolean(existing.driverId);
        return this.toEmergencyDto(
          existing,
          true,
          driverNotified,
          driverNotified ? existing.driverId : undefined,
          snapshot,
          actions,
        );
      }

      let resolvedDriverId = input.driverId;
      if (!resolvedDriverId && input.tripId) {
        resolvedDriverId = (await this.repository.findActiveDriverForTrip(input.tripId, client)) ?? undefined;
      }

      const emergency = EmergencySos.activate({
        tenantId,
        clientEventId: input.clientEventId,
        initiatorType: input.initiatorType,
        initiatorId: input.initiatorId,
        tripId: input.tripId,
        workServiceId: input.workServiceId,
        vehicleId: input.vehicleId,
        driverId: resolvedDriverId,
        latitude: input.latitude,
        longitude: input.longitude,
        now,
      });

      await this.repository.saveEmergency(emergency, client);

      const snapshot = input.tripId
        ? await this.repository.snapshotOnboardPassengers(tenantId, emergency.id, input.tripId, client)
        : [];

      const driverNotified = input.initiatorType === 'PASSENGER' && Boolean(resolvedDriverId);

      await this.repository.appendEmergencyAction(
        {
          id: randomUUID(),
          tenantId,
          emergencyId: emergency.id,
          actionType: 'ACTIVATED',
          actorId: toUuidOrNull(input.initiatorId) ?? undefined,
          notes: input.notes ?? (driverNotified ? 'Passenger SOS activated; driver immediately alerted' : 'SOS activated'),
          occurredAt: now,
        },
        client,
      );

      await this.outboxRepository.append(client, {
        eventId: randomUUID(),
        tenantId,
        aggregateType: 'EmergencySos',
        aggregateId: emergency.id,
        aggregateVersion: 1,
        schemaVersion: 1,
        occurredAt: now,
        eventType: 'EmergencySosActivated',
        payload: {
          emergencyId: emergency.id,
          priority: 'CRITICAL',
          initiatorType: emergency.initiatorType,
          initiatorId: emergency.initiatorId,
          tripId: emergency.tripId ?? null,
          driverNotified,
          notifiedDriverId: driverNotified ? (resolvedDriverId ?? null) : null,
          onboardPassengerCount: snapshot.length,
        },
      });

      await client.query(
        `INSERT INTO audit.audit_records (
           tenant_id, actor_type, actor_id, action, resource_type, resource_id, after_state
         ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
        [
          tenantId,
          input.initiatorType,
          toUuidOrNull(input.initiatorId),
          'EMERGENCY_SOS_ACTIVATED',
          'EmergencySos',
          emergency.id,
          JSON.stringify({
            priority: 'CRITICAL',
            tripId: emergency.tripId ?? null,
            driverNotified,
            notifiedDriverId: resolvedDriverId ?? null,
          }),
        ],
      );

      const actions = await this.repository.listEmergencyActions(emergency.id, client);
      return this.toEmergencyDto(
        emergency,
        false,
        driverNotified,
        driverNotified ? resolvedDriverId : undefined,
        snapshot,
        actions,
      );
    });
  }

  async transitionEmergency(
    tenantId: string,
    emergencyId: string,
    action: 'ACKNOWLEDGE' | 'RESOLVE' | 'CLOSE',
    notes?: string,
    actorId = 'system',
    now: Date = new Date(),
  ): Promise<EmergencySosDto> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const emergency = await this.repository.findEmergencyById(emergencyId, client);
      if (!emergency) {
        throw new SafetyDomainError(`Emergency not found: ${emergencyId}`, 'EMERGENCY_NOT_FOUND');
      }

      if (action === 'ACKNOWLEDGE') {
        emergency.acknowledge();
      } else if (action === 'RESOLVE') {
        emergency.resolve(notes ?? '', now);
      } else {
        emergency.close(now);
      }

      await this.repository.saveEmergency(emergency, client);
      const saved = (await this.repository.findEmergencyById(emergencyId, client)) ?? emergency;

      const actorUuid = toUuidOrNull(actorId) ?? undefined;
      await this.repository.appendEmergencyAction(
        {
          id: randomUUID(),
          tenantId,
          emergencyId: saved.id,
          actionType: action,
          actorId: actorUuid,
          notes,
          occurredAt: now,
        },
        client,
      );

      await this.outboxRepository.append(client, {
        eventId: randomUUID(),
        tenantId,
        aggregateType: 'EmergencySos',
        aggregateId: saved.id,
        aggregateVersion: saved.version,
        schemaVersion: 1,
        occurredAt: now,
        eventType:
          action === 'ACKNOWLEDGE'
            ? 'EmergencySosAcknowledged'
            : action === 'RESOLVE'
              ? 'EmergencySosResolved'
              : 'EmergencySosClosed',
        payload: {
          emergencyId: saved.id,
          status: saved.status,
          resolutionNote: saved.resolutionNote ?? null,
        },
      });

      const snapshot = await this.repository.listEmergencyPassengerSnapshots(saved.id, client);
      const actions = await this.repository.listEmergencyActions(saved.id, client);
      const driverNotified = saved.initiatorType === 'PASSENGER' && Boolean(saved.driverId);

      return this.toEmergencyDto(
        saved,
        false,
        driverNotified,
        driverNotified ? saved.driverId : undefined,
        snapshot,
        actions,
      );
    });
  }

  async getEmergency(tenantId: string, emergencyId: string): Promise<EmergencySosDto> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const emergency = await this.repository.findEmergencyById(emergencyId, client);
      if (!emergency) {
        throw new SafetyDomainError(`Emergency not found: ${emergencyId}`, 'EMERGENCY_NOT_FOUND');
      }
      const snapshot = await this.repository.listEmergencyPassengerSnapshots(emergency.id, client);
      const actions = await this.repository.listEmergencyActions(emergency.id, client);
      const driverNotified = emergency.initiatorType === 'PASSENGER' && Boolean(emergency.driverId);
      return this.toEmergencyDto(
        emergency,
        false,
        driverNotified,
        driverNotified ? emergency.driverId : undefined,
        snapshot,
        actions,
      );
    });
  }

  private toOccurrenceDto(o: Occurrence, actions: OccurrenceActionRecord[]): OccurrenceDto {
    return {
      id: o.id,
      tripId: o.tripId,
      vehicleId: o.vehicleId,
      category: o.category,
      severity: o.severity,
      status: o.status,
      description: o.description,
      occurredAt: o.occurredAt.toISOString(),
      actions,
      version: o.version,
    };
  }

  private toEmergencyDto(
    e: EmergencySos,
    deduplicated: boolean,
    driverNotified: boolean,
    notifiedDriverId: string | undefined,
    passengerSnapshot: EmergencyPassengerSnapshotRecord[],
    actions: EmergencyActionRecord[],
  ): EmergencySosDto {
    return {
      id: e.id,
      clientEventId: e.clientEventId,
      initiatorType: e.initiatorType,
      initiatorId: e.initiatorId,
      tripId: e.tripId,
      vehicleId: e.vehicleId,
      driverId: e.driverId,
      status: e.status,
      priority: e.priority,
      activatedAt: e.activatedAt.toISOString(),
      resolvedAt: e.resolvedAt?.toISOString(),
      resolutionNote: e.resolutionNote,
      closedAt: e.closedAt?.toISOString(),
      deduplicated,
      driverNotified,
      notifiedDriverId,
      passengerSnapshot,
      actions,
      version: e.version,
    };
  }
}
