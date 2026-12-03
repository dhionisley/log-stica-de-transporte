import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { POSTGRES_POOL } from '../../../common/database/database.module';
import { PostgresOutboxRepository } from '../../outbox/infrastructure/postgres-outbox.repository';
import { TrackingSession } from '../domain/tracking-session.entity';
import { MAX_POSITION_BATCH_SIZE, validatePositionItem } from '../domain/position-validator';
import {
  TRACKING_REPOSITORY_TOKEN,
  type CurrentPositionRecord,
  type ITrackingRepository,
} from '../domain/tracking.repository';
import {
  type IngestPositionItemInput,
  type PositionSource,
  type TrackingContextType,
  type TrackingSubjectType,
  TrackingDomainError,
} from '../domain/tracking.types';

export interface TrackingSessionResponseDto {
  id: string;
  tenantId: string;
  subjectType: TrackingSubjectType;
  subjectId: string;
  contextType: TrackingContextType;
  contextId: string;
  vehicleId?: string;
  startedAt: string;
  endedAt?: string;
  authorizationReason: string;
  status: string;
}

export interface IngestPositionsResultDto {
  sessionId: string;
  accepted: number;
  deduplicated: number;
}

function toUuidOrNull(val?: string | null): string | null {
  if (!val) return null;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val) ? val : null;
}

@Injectable()
export class TrackingManagementService {
  constructor(
    @Inject(POSTGRES_POOL)
    private readonly pool: Pool,
    @Inject(TRACKING_REPOSITORY_TOKEN)
    private readonly repository: ITrackingRepository,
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

  async openSession(
    tenantId: string,
    input: {
      subjectType: TrackingSubjectType;
      subjectId: string;
      contextType: TrackingContextType;
      contextId: string;
      vehicleId?: string;
      authorizationReason: string;
    },
    actorId = 'system',
    now: Date = new Date(),
  ): Promise<TrackingSessionResponseDto> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const ctx = await this.repository.checkOperationalContext(
        input.contextType,
        input.contextId,
        client,
      );
      if (!ctx.exists || !ctx.isActive) {
        throw new TrackingDomainError(
          `Operational context ${input.contextType}:${input.contextId} is not active (status: ${ctx.status ?? 'NOT_FOUND'})`,
          'TRACKING_CONTEXT_NOT_ACTIVE',
        );
      }

      const session = TrackingSession.open({
        tenantId,
        subjectType: input.subjectType,
        subjectId: input.subjectId,
        contextType: input.contextType,
        contextId: input.contextId,
        vehicleId: input.vehicleId ?? ctx.assignedVehicleId,
        authorizationReason: input.authorizationReason,
        now,
      });

      await this.repository.saveSession(session, client);

      await this.outboxRepository.append(client, {
        eventId: randomUUID(),
        tenantId,
        aggregateType: 'TrackingSession',
        aggregateId: session.id,
        aggregateVersion: 1,
        schemaVersion: 1,
        occurredAt: now,
        eventType: 'TrackingSessionOpened',
        payload: {
          sessionId: session.id,
          subjectType: session.subjectType,
          subjectId: session.subjectId,
          contextType: session.contextType,
          contextId: session.contextId,
          vehicleId: session.vehicleId ?? null,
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
          'TRACKING_SESSION_OPENED',
          'TrackingSession',
          session.id,
          JSON.stringify({
            contextType: session.contextType,
            contextId: session.contextId,
            authorizationReason: session.authorizationReason,
          }),
        ],
      );

      return this.toSessionDto(session);
    });
  }

  async closeSession(
    tenantId: string,
    sessionId: string,
    actorId = 'system',
    now: Date = new Date(),
  ): Promise<TrackingSessionResponseDto> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const session = await this.repository.findSessionById(sessionId, client);
      if (!session) {
        throw new TrackingDomainError(`Tracking session not found: ${sessionId}`, 'TRACKING_SESSION_NOT_FOUND');
      }

      session.close(now);
      await this.repository.saveSession(session, client);

      await this.outboxRepository.append(client, {
        eventId: randomUUID(),
        tenantId,
        aggregateType: 'TrackingSession',
        aggregateId: session.id,
        aggregateVersion: 2,
        schemaVersion: 1,
        occurredAt: now,
        eventType: 'TrackingSessionClosed',
        payload: {
          sessionId: session.id,
          endedAt: now.toISOString(),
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
          'TRACKING_SESSION_CLOSED',
          'TrackingSession',
          session.id,
          JSON.stringify({ status: session.status, endedAt: now.toISOString() }),
        ],
      );

      return this.toSessionDto(session);
    });
  }

  async getSession(tenantId: string, sessionId: string): Promise<TrackingSessionResponseDto> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const session = await this.repository.findSessionById(sessionId, client);
      if (!session) {
        throw new TrackingDomainError(`Tracking session not found: ${sessionId}`, 'TRACKING_SESSION_NOT_FOUND');
      }
      return this.toSessionDto(session);
    });
  }

  /**
   * Ingestão dedicada de posições GPS em lote.
   * Deliberadamente NÃO publica eventos no Transactional Outbox para não congestionar o barramento de negócios.
   */
  async ingestPositions(
    tenantId: string,
    input: {
      sessionId: string;
      source?: PositionSource;
      positions: IngestPositionItemInput[];
    },
    serverNow: Date = new Date(),
  ): Promise<IngestPositionsResultDto> {
    if (input.positions.length === 0) {
      return { sessionId: input.sessionId, accepted: 0, deduplicated: 0 };
    }
    if (input.positions.length > MAX_POSITION_BATCH_SIZE) {
      throw new TrackingDomainError(
        `Position batch exceeds maximum of ${MAX_POSITION_BATCH_SIZE}`,
        'POSITION_BATCH_TOO_LARGE',
      );
    }

    for (const pos of input.positions) {
      validatePositionItem(pos);
    }

    return this.withTenantTransaction(tenantId, async (client) => {
      const session = await this.repository.findSessionById(input.sessionId, client);
      if (!session) {
        throw new TrackingDomainError(
          `Tracking session not found or not active: ${input.sessionId}`,
          'TRACKING_CONTEXT_NOT_ACTIVE',
        );
      }
      session.assertCanIngest();

      const ctx = await this.repository.checkOperationalContext(
        session.contextType,
        session.contextId,
        client,
      );
      if (!ctx.exists || !ctx.isActive) {
        throw new TrackingDomainError(
          `Operational context ${session.contextType}:${session.contextId} is no longer active`,
          'TRACKING_CONTEXT_NOT_ACTIVE',
        );
      }

      const source: PositionSource = input.source ?? 'MOBILE_DRIVER';
      const sorted = [...input.positions].sort(
        (a, b) => a.recordedAtDevice.getTime() - b.recordedAtDevice.getTime(),
      );

      let accepted = 0;
      let deduplicated = 0;

      for (const item of sorted) {
        const inserted = await this.repository.insertPositionEventIdempotent(
          {
            id: randomUUID(),
            tenantId,
            sessionId: session.id,
            positionId: item.positionId,
            subjectType: session.subjectType,
            subjectId: session.subjectId,
            tripId: session.contextType === 'TRIP' ? session.contextId : undefined,
            workServiceId: session.contextType === 'WORK_SERVICE' ? session.contextId : undefined,
            vehicleId: session.vehicleId,
            recordedAtDevice: item.recordedAtDevice,
            receivedAtServer: serverNow,
            latitude: item.latitude,
            longitude: item.longitude,
            accuracyM: item.accuracyM,
            speedMps: item.speedMps,
            headingDeg: item.headingDeg,
            operationalContext: `${session.contextType}:${session.contextId}`,
            deviceId: toUuidOrNull(item.deviceId) ?? undefined,
            sequenceNo: item.sequenceNo,
            metadata: item.metadata ?? {},
          },
          client,
        );

        if (inserted) {
          accepted += 1;
        } else {
          deduplicated += 1;
        }
      }

      const latest = sorted[sorted.length - 1];
      await this.repository.upsertCurrentPosition(
        {
          tenantId,
          subjectType: session.subjectType,
          subjectId: session.subjectId,
          tripId: session.contextType === 'TRIP' ? session.contextId : undefined,
          vehicleId: session.vehicleId,
          recordedAtDevice: latest.recordedAtDevice,
          receivedAtServer: serverNow,
          latitude: latest.latitude,
          longitude: latest.longitude,
          accuracyM: latest.accuracyM,
          speedMps: latest.speedMps,
          headingDeg: latest.headingDeg,
          source,
        },
        client,
      );

      // Se a sessão for de DRIVER ou VEHICLE com vehicleId definido, mantém projeção de VEHICLE sincronizada
      if (session.vehicleId && session.subjectType !== 'VEHICLE') {
        await this.repository.upsertCurrentPosition(
          {
            tenantId,
            subjectType: 'VEHICLE',
            subjectId: session.vehicleId,
            tripId: session.contextType === 'TRIP' ? session.contextId : undefined,
            vehicleId: session.vehicleId,
            recordedAtDevice: latest.recordedAtDevice,
            receivedAtServer: serverNow,
            latitude: latest.latitude,
            longitude: latest.longitude,
            accuracyM: latest.accuracyM,
            speedMps: latest.speedMps,
            headingDeg: latest.headingDeg,
            source,
          },
          client,
        );
      }

      return { sessionId: session.id, accepted, deduplicated };
    });
  }

  async getSessionTrajectory(tenantId: string, sessionId: string, limit = 500) {
    return this.withTenantTransaction(tenantId, async (client) => {
      const session = await this.repository.findSessionById(sessionId, client);
      if (!session) {
        throw new TrackingDomainError(`Tracking session not found: ${sessionId}`, 'TRACKING_SESSION_NOT_FOUND');
      }
      const points = await this.repository.listSessionTrajectory(sessionId, limit, client);
      return {
        sessionId: session.id,
        status: session.status,
        points: points.map((p) => ({
          positionId: p.positionId,
          latitude: p.latitude,
          longitude: p.longitude,
          accuracyM: p.accuracyM,
          speedMps: p.speedMps,
          headingDeg: p.headingDeg,
          recordedAtDevice: p.recordedAtDevice.toISOString(),
          receivedAtServer: p.receivedAtServer.toISOString(),
        })),
      };
    });
  }

  /**
   * Gate rigoroso de visibilidade do passageiro:
   * Só permite consultar o veículo ativamente atribuído à própria viagem em curso.
   */
  async getPassengerCurrentVehiclePosition(
    tenantId: string,
    employeeId: string,
    requestedVehicleId?: string,
  ): Promise<{ tripId: string; vehicleId: string; position: CurrentPositionRecord | null }> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const auth = await this.repository.findPassengerAuthorizedVehicle(
        employeeId,
        requestedVehicleId,
        client,
      );
      if (!auth.authorized || !auth.vehicleId || !auth.tripId) {
        throw new TrackingDomainError(
          'Passenger is not authorized to view this vehicle position',
          'PASSENGER_VEHICLE_VISIBILITY_DENIED',
        );
      }

      const position = await this.repository.findCurrentPosition('VEHICLE', auth.vehicleId, client);
      return {
        tripId: auth.tripId,
        vehicleId: auth.vehicleId,
        position,
      };
    });
  }

  private toSessionDto(session: TrackingSession): TrackingSessionResponseDto {
    return {
      id: session.id,
      tenantId: session.tenantId,
      subjectType: session.subjectType,
      subjectId: session.subjectId,
      contextType: session.contextType,
      contextId: session.contextId,
      vehicleId: session.vehicleId,
      startedAt: session.startedAt.toISOString(),
      endedAt: session.endedAt?.toISOString(),
      authorizationReason: session.authorizationReason,
      status: session.status,
    };
  }
}
