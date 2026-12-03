import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { POSTGRES_POOL } from '../../../common/database/database.module';
import { PostgresOutboxRepository } from '../../outbox/infrastructure/postgres-outbox.repository';
import {
  DEFAULT_GEOFENCE_ESCALATION_POLICY,
  evaluateGeofenceExitEscalation,
  type GeofenceEscalationPolicyConfig,
} from '../domain/service-geofence.policy';
import {
  SERVICE_GEOFENCE_REPOSITORY_TOKEN,
  type IServiceGeofenceRepository,
} from '../domain/service-geofence.repository';
import {
  type GeofenceEscalationLevel,
  type GeofenceState,
  type WorkServiceStatus,
  WorkServiceDomainError,
} from '../domain/work-service.types';

export interface ServiceExecutionDto {
  workServiceId: string;
  status: WorkServiceStatus;
  geofenceState: GeofenceState;
  actualStartAt?: string;
  actualEndAt?: string;
  escalationLevel?: GeofenceEscalationLevel;
  blameAssigned: false;
  version: number;
}

function toUuidOrNull(val?: string | null): string | null {
  if (!val) return null;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val) ? val : null;
}

@Injectable()
export class ServiceGeofenceExecutionService {
  constructor(
    @Inject(POSTGRES_POOL)
    private readonly pool: Pool,
    @Inject(SERVICE_GEOFENCE_REPOSITORY_TOKEN)
    private readonly repository: IServiceGeofenceRepository,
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

  async configureEscalationPolicy(
    tenantId: string,
    clientCompanyId: string,
    input: {
      notifyAfterSeconds: number;
      escalateAfterSeconds: number;
      notifySupervisor: boolean;
      notifyClientCompany: boolean;
    },
    actorId = 'system',
    now: Date = new Date(),
  ): Promise<GeofenceEscalationPolicyConfig> {
    if (input.notifyAfterSeconds < 0 || input.escalateAfterSeconds < input.notifyAfterSeconds) {
      throw new WorkServiceDomainError(
        'escalateAfterSeconds must be >= notifyAfterSeconds >= 0',
        'INVALID_ESCALATION_POLICY',
      );
    }

    return this.withTenantTransaction(tenantId, async (client) => {
      const saved = await this.repository.upsertEscalationPolicy(
        tenantId,
        clientCompanyId,
        { ...input, autoBlameProhibited: true },
        now,
        client,
      );

      const actorUuid = toUuidOrNull(actorId);
      await client.query(
        `INSERT INTO audit.audit_records (
           tenant_id, actor_type, actor_id, action, resource_type, resource_id, after_state
         ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
        [
          tenantId,
          actorUuid ? 'USER' : 'SYSTEM',
          actorUuid,
          'GEOFENCE_ESCALATION_POLICY_UPDATED',
          'ClientCompany',
          clientCompanyId,
          JSON.stringify(saved),
        ],
      );

      return saved;
    });
  }

  async startService(
    tenantId: string,
    workServiceId: string,
    input: {
      employeeId: string;
      latitude: number;
      longitude: number;
      accuracyM?: number;
      deviceRecordedAt?: Date;
      transportDelayEvidenceTripId?: string;
    },
    actorId = 'system',
    serverNow: Date = new Date(),
  ): Promise<ServiceExecutionDto> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const service = await this.repository.findWorkServiceWithGeofence(workServiceId, client);
      if (!service) {
        throw new WorkServiceDomainError(
          `WorkService not found: ${workServiceId}`,
          'WORK_SERVICE_NOT_FOUND',
        );
      }

      const isInside = await this.repository.isPointInsideServiceLocation(
        service.locationId,
        input.latitude,
        input.longitude,
        client,
      );

      const effectiveAt = input.deviceRecordedAt ?? serverNow;
      service.startExecution({
        employeeId: input.employeeId,
        isInsideGeofence: isInside,
        effectiveAt,
      });

      await this.repository.updateWorkServiceExecution(service, client);
      const saved = (await this.repository.findWorkServiceWithGeofence(workServiceId, client)) ?? service;

      await this.repository.upsertAttendance(
        {
          id: randomUUID(),
          tenantId,
          workServiceId: saved.id,
          startedAtDevice: effectiveAt,
          startedAtServer: serverNow,
          startLat: input.latitude,
          startLng: input.longitude,
          transportDelayEvidenceTripId: input.transportDelayEvidenceTripId,
          status: 'ACTIVE',
        },
        client,
      );

      await this.repository.appendGeofenceEvent(
        {
          id: randomUUID(),
          tenantId,
          workServiceId: saved.id,
          employeeId: saved.employeeId,
          eventType: 'START_VALIDATED',
          recordedAtDevice: effectiveAt,
          receivedAtServer: serverNow,
          latitude: input.latitude,
          longitude: input.longitude,
          accuracyM: input.accuracyM,
          transportDelayEvidenceTripId: input.transportDelayEvidenceTripId,
          escalationLevel: 'NONE',
          blameAssigned: false,
          metadata: { insideGeofence: true },
        },
        client,
      );

      await this.outboxRepository.append(client, {
        eventId: randomUUID(),
        tenantId,
        aggregateType: 'WorkService',
        aggregateId: saved.id,
        aggregateVersion: saved.version,
        schemaVersion: 1,
        occurredAt: serverNow,
        eventType: 'WorkServiceStarted',
        payload: {
          workServiceId: saved.id,
          employeeId: saved.employeeId,
          status: saved.status,
          geofenceState: saved.geofenceState,
          transportDelayEvidenceTripId: input.transportDelayEvidenceTripId ?? null,
        },
      });

      const actorUuid = toUuidOrNull(actorId);
      await client.query(
        `INSERT INTO audit.audit_records (
           tenant_id, actor_type, actor_id, action, resource_type, resource_id, after_state
         ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
        [
          tenantId,
          actorUuid ? 'USER' : 'SYSTEM',
          actorUuid,
          'WORK_SERVICE_STARTED',
          'WorkService',
          saved.id,
          JSON.stringify({
            status: saved.status,
            geofenceState: saved.geofenceState,
            deviceRecordedAt: effectiveAt.toISOString(),
            serverReceivedAt: serverNow.toISOString(),
          }),
        ],
      );

      return {
        workServiceId: saved.id,
        status: saved.status,
        geofenceState: saved.geofenceState,
        actualStartAt: saved.actualStartAt?.toISOString(),
        actualEndAt: saved.actualEndAt?.toISOString(),
        escalationLevel: 'NONE',
        blameAssigned: false,
        version: saved.version,
      };
    });
  }

  /**
   * Registra saída (`EXIT`) ou retorno (`RETURN`) de geofence durante serviço `ACTIVE`.
   * Nunca muda o status principal (`ACTIVE`) e nunca atribui culpa automaticamente.
   */
  async recordGeofenceTransition(
    tenantId: string,
    workServiceId: string,
    input: {
      eventType: 'EXIT' | 'RETURN';
      latitude: number;
      longitude: number;
      accuracyM?: number;
      outsideDurationSeconds?: number;
      deviceRecordedAt?: Date;
      transportDelayEvidenceTripId?: string;
      reason?: string;
    },
    actorId = 'system',
    serverNow: Date = new Date(),
  ): Promise<ServiceExecutionDto> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const service = await this.repository.findWorkServiceWithGeofence(workServiceId, client);
      if (!service) {
        throw new WorkServiceDomainError(
          `WorkService not found: ${workServiceId}`,
          'WORK_SERVICE_NOT_FOUND',
        );
      }

      const effectiveAt = input.deviceRecordedAt ?? serverNow;
      let escalationLevel: GeofenceEscalationLevel = 'NONE';

      if (input.eventType === 'EXIT') {
        service.recordGeofenceExit(effectiveAt);
        const policy =
          (await this.repository.findEscalationPolicy(service.clientCompanyId, client)) ??
          DEFAULT_GEOFENCE_ESCALATION_POLICY;
        const decision = evaluateGeofenceExitEscalation(
          input.outsideDurationSeconds ?? 0,
          policy,
        );
        escalationLevel = decision.level;
      } else {
        service.recordGeofenceReturn(effectiveAt);
      }

      await this.repository.updateWorkServiceExecution(service, client);
      const saved = (await this.repository.findWorkServiceWithGeofence(workServiceId, client)) ?? service;

      await this.repository.appendGeofenceEvent(
        {
          id: randomUUID(),
          tenantId,
          workServiceId: saved.id,
          employeeId: saved.employeeId,
          eventType: input.eventType,
          recordedAtDevice: effectiveAt,
          receivedAtServer: serverNow,
          latitude: input.latitude,
          longitude: input.longitude,
          accuracyM: input.accuracyM,
          transportDelayEvidenceTripId: input.transportDelayEvidenceTripId,
          escalationLevel,
          blameAssigned: false,
          reason: input.reason,
          metadata: {
            outsideDurationSeconds: input.outsideDurationSeconds ?? 0,
            autoBlameProhibited: true,
          },
        },
        client,
      );

      await this.outboxRepository.append(client, {
        eventId: randomUUID(),
        tenantId,
        aggregateType: 'WorkService',
        aggregateId: saved.id,
        aggregateVersion: saved.version,
        schemaVersion: 1,
        occurredAt: serverNow,
        eventType:
          input.eventType === 'EXIT' ? 'WorkServiceGeofenceExited' : 'WorkServiceGeofenceReturned',
        payload: {
          workServiceId: saved.id,
          status: saved.status,
          geofenceState: saved.geofenceState,
          escalationLevel,
          blameAssigned: false,
          transportDelayEvidenceTripId: input.transportDelayEvidenceTripId ?? null,
        },
      });

      const actorUuid = toUuidOrNull(actorId);
      await client.query(
        `INSERT INTO audit.audit_records (
           tenant_id, actor_type, actor_id, action, resource_type, resource_id, after_state
         ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
        [
          tenantId,
          actorUuid ? 'USER' : 'SYSTEM',
          actorUuid,
          input.eventType === 'EXIT' ? 'WORK_SERVICE_GEOFENCE_EXIT' : 'WORK_SERVICE_GEOFENCE_RETURN',
          'WorkService',
          saved.id,
          JSON.stringify({
            status: saved.status,
            geofenceState: saved.geofenceState,
            escalationLevel,
            blameAssigned: false,
          }),
        ],
      );

      return {
        workServiceId: saved.id,
        status: saved.status,
        geofenceState: saved.geofenceState,
        actualStartAt: saved.actualStartAt?.toISOString(),
        actualEndAt: saved.actualEndAt?.toISOString(),
        escalationLevel,
        blameAssigned: false,
        version: saved.version,
      };
    });
  }

  async completeServiceExecution(
    tenantId: string,
    workServiceId: string,
    input: {
      employeeId?: string;
      latitude: number;
      longitude: number;
      accuracyM?: number;
      deviceRecordedAt?: Date;
      adminExceptionReason?: string;
    },
    actorId = 'system',
    serverNow: Date = new Date(),
  ): Promise<ServiceExecutionDto> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const service = await this.repository.findWorkServiceWithGeofence(workServiceId, client);
      if (!service) {
        throw new WorkServiceDomainError(
          `WorkService not found: ${workServiceId}`,
          'WORK_SERVICE_NOT_FOUND',
        );
      }

      const isInside = await this.repository.isPointInsideServiceLocation(
        service.locationId,
        input.latitude,
        input.longitude,
        client,
      );

      const effectiveAt = input.deviceRecordedAt ?? serverNow;
      service.completeExecution({
        employeeId: input.employeeId,
        isInsideGeofence: isInside,
        effectiveAt,
        adminExceptionReason: input.adminExceptionReason,
      });

      await this.repository.updateWorkServiceExecution(service, client);
      const saved = (await this.repository.findWorkServiceWithGeofence(workServiceId, client)) ?? service;

      const hasAdminException = Boolean(
        input.adminExceptionReason && input.adminExceptionReason.trim().length >= 3,
      );

      await this.repository.upsertAttendance(
        {
          id: randomUUID(),
          tenantId,
          workServiceId: saved.id,
          completedAtDevice: effectiveAt,
          completedAtServer: serverNow,
          completionLat: input.latitude,
          completionLng: input.longitude,
          adminExceptionReason: input.adminExceptionReason,
          status: hasAdminException ? 'ADMIN_COMPLETED' : 'COMPLETED',
        },
        client,
      );

      await this.repository.appendGeofenceEvent(
        {
          id: randomUUID(),
          tenantId,
          workServiceId: saved.id,
          employeeId: saved.employeeId,
          eventType: 'COMPLETE_VALIDATED',
          recordedAtDevice: effectiveAt,
          receivedAtServer: serverNow,
          latitude: input.latitude,
          longitude: input.longitude,
          accuracyM: input.accuracyM,
          escalationLevel: 'NONE',
          blameAssigned: false,
          reason: input.adminExceptionReason,
          metadata: { insideGeofence: isInside, adminException: hasAdminException },
        },
        client,
      );

      await this.outboxRepository.append(client, {
        eventId: randomUUID(),
        tenantId,
        aggregateType: 'WorkService',
        aggregateId: saved.id,
        aggregateVersion: saved.version,
        schemaVersion: 1,
        occurredAt: serverNow,
        eventType: 'WorkServiceCompleted',
        payload: {
          workServiceId: saved.id,
          status: saved.status,
          adminException: hasAdminException,
        },
      });

      const actorUuid = toUuidOrNull(actorId);
      await client.query(
        `INSERT INTO audit.audit_records (
           tenant_id, actor_type, actor_id, action, resource_type, resource_id, reason, after_state
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)`,
        [
          tenantId,
          hasAdminException ? 'ADMIN' : actorUuid ? 'USER' : 'SYSTEM',
          actorUuid,
          'WORK_SERVICE_COMPLETED',
          'WorkService',
          saved.id,
          input.adminExceptionReason ?? null,
          JSON.stringify({ status: saved.status, adminException: hasAdminException }),
        ],
      );

      return {
        workServiceId: saved.id,
        status: saved.status,
        geofenceState: saved.geofenceState,
        actualStartAt: saved.actualStartAt?.toISOString(),
        actualEndAt: saved.actualEndAt?.toISOString(),
        escalationLevel: 'NONE',
        blameAssigned: false,
        version: saved.version,
      };
    });
  }

  async listGeofenceEvents(tenantId: string, workServiceId: string) {
    return this.withTenantTransaction(tenantId, async (client) => {
      const events = await this.repository.listGeofenceEvents(workServiceId, client);
      return events.map((e) => ({
        id: e.id,
        workServiceId: e.workServiceId,
        employeeId: e.employeeId,
        eventType: e.eventType,
        recordedAtDevice: e.recordedAtDevice.toISOString(),
        receivedAtServer: e.receivedAtServer.toISOString(),
        latitude: e.latitude,
        longitude: e.longitude,
        accuracyM: e.accuracyM,
        transportDelayEvidenceTripId: e.transportDelayEvidenceTripId,
        escalationLevel: e.escalationLevel,
        blameAssigned: e.blameAssigned,
        reason: e.reason,
      }));
    });
  }
}
