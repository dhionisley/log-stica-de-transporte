import { Inject, Injectable } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { POSTGRES_POOL } from '../../../common/database/database.module';
import { buildRealtimeEnvelope, parseRealtimeChannel } from '../domain/realtime-channel';
import {
  OPERATIONS_CENTER_REPOSITORY_TOKEN,
  type IOperationsCenterRepository,
} from '../domain/operations-center.repository';
import {
  type RealtimeActorRole,
  type RealtimeEventEnvelope,
  OperationsCenterDomainError,
} from '../domain/operations-center.types';

export interface AuthorizeSubscriptionRequest {
  channel: string;
  actorRole: RealtimeActorRole;
  actorSubjectId: string;
}

export interface AuthorizedSubscriptionDescriptor {
  authorized: true;
  tenantId: string;
  channel: string;
  scopedTopic: string;
  grantedAt: string;
}

@Injectable()
export class RealtimeGatewayService {
  constructor(
    @Inject(POSTGRES_POOL)
    private readonly pool: Pool,
    @Inject(OPERATIONS_CENTER_REPOSITORY_TOKEN)
    private readonly repository: IOperationsCenterRepository,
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

  /**
   * Autoriza subscrições realtime no servidor.
   * Passageiros NUNCA podem subscrever `operations.overview` ou `vehicle.{qualquerId}`
   * fora da própria viagem ativa.
   */
  async authorizeSubscription(
    tenantId: string,
    req: AuthorizeSubscriptionRequest,
    now: Date = new Date(),
  ): Promise<AuthorizedSubscriptionDescriptor> {
    const parsed = parseRealtimeChannel(req.channel);

    const granted = await this.withTenantTransaction(tenantId, async (client) => {
      if (parsed.kind === 'USER_SELF') {
        return true;
      }

      if (req.actorRole === 'ADMIN' || req.actorRole === 'OPERATOR') {
        return true;
      }

      if (parsed.kind === 'OPERATIONS_OVERVIEW' || parsed.kind === 'EMERGENCY') {
        return false;
      }

      if (req.actorRole === 'PASSENGER') {
        if (parsed.kind === 'TRIP' && parsed.resourceId) {
          return this.repository.isPassengerLinkedToTrip(
            req.actorSubjectId,
            parsed.resourceId,
            client,
          );
        }
        if (parsed.kind === 'VEHICLE' && parsed.resourceId) {
          return this.repository.isPassengerLinkedToVehicle(
            req.actorSubjectId,
            parsed.resourceId,
            client,
          );
        }
        return false;
      }

      if (req.actorRole === 'DRIVER') {
        if (parsed.kind === 'TRIP' && parsed.resourceId) {
          return this.repository.isDriverLinkedToTrip(
            req.actorSubjectId,
            parsed.resourceId,
            client,
          );
        }
        return false;
      }

      return false;
    });

    if (!granted) {
      throw new OperationsCenterDomainError(
        `Subscription denied for role ${req.actorRole} on channel ${parsed.raw}`,
        'REALTIME_SUBSCRIPTION_DENIED',
      );
    }

    return {
      authorized: true,
      tenantId,
      channel: parsed.raw,
      scopedTopic: `tenant:${tenantId}:${parsed.raw}`,
      grantedAt: now.toISOString(),
    };
  }

  createEventEnvelope<T extends Record<string, unknown>>(input: {
    type: string;
    resourceType: string;
    resourceId: string;
    resourceVersion: number;
    data: T;
    now?: Date;
  }): RealtimeEventEnvelope<T> {
    return buildRealtimeEnvelope(input);
  }
}
