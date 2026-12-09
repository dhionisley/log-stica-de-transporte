import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { POSTGRES_POOL } from '../../../common/database/database.module';
import {
  type INotificationChannelPort,
  mapOutboxEventToNotificationIntent,
  NOTIFICATION_CHANNEL_PORT_TOKEN,
  type NotificationChannel,
  type NotificationDispatchResult,
  type NotificationPriority,
  type NotificationTemplateKey,
  renderNotificationTemplate,
} from '../domain/notification-channel.port';

export interface CreateNotificationIntentInput {
  eventType: string;
  templateKey: NotificationTemplateKey;
  priority: NotificationPriority;
  recipientIds?: string[];
  channels?: NotificationChannel[];
  payload?: Record<string, unknown>;
}

export interface NotificationIntentDispatchResult {
  id: string;
  tenantId: string;
  eventType: string;
  templateKey: NotificationTemplateKey;
  priority: NotificationPriority;
  title: string;
  body: string;
  deliveries: NotificationDispatchResult[];
  allDelivered: boolean;
  createdAt: string;
}

export interface NotificationIntentSummary {
  id: string;
  tenantId: string;
  eventType: string;
  priority: NotificationPriority;
  templateKey: string;
  payload: Record<string, unknown>;
  createdAt: string;
}

function toUuidOrNull(val?: string | null): string | null {
  if (!val) return null;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val)
    ? val
    : null;
}

@Injectable()
export class NotificationDispatcherService {
  constructor(
    @Inject(POSTGRES_POOL)
    private readonly pool: Pool,
    @Inject(NOTIFICATION_CHANNEL_PORT_TOKEN)
    private readonly channelPort: INotificationChannelPort,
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

  async enqueueAndDispatchIntent(
    tenantId: string,
    input: CreateNotificationIntentInput,
    actorId = 'system',
  ): Promise<NotificationIntentDispatchResult> {
    const intentId = randomUUID();
    const now = new Date();
    const payload = input.payload ?? {};
    const recipientIds = input.recipientIds ?? [];

    const rendered = renderNotificationTemplate(
      input.templateKey,
      input.priority,
      payload,
      input.channels,
    );

    const deliveries: NotificationDispatchResult[] = [];
    for (const channel of rendered.channels) {
      const outcome = await this.channelPort.send({
        intentId,
        tenantId,
        channel,
        priority: rendered.priority,
        templateKey: rendered.templateKey,
        title: rendered.title,
        body: rendered.body,
        recipientIds,
        metadata: payload,
      });
      deliveries.push(outcome);
    }

    // Fallback automático para IN_APP quando uma notificação HIGH/CRITICAL falha em todos os canais primários
    const deliveredAny = deliveries.some((d) => d.delivered);
    if (
      !deliveredAny &&
      (rendered.priority === 'CRITICAL' || rendered.priority === 'HIGH') &&
      !rendered.channels.includes('IN_APP')
    ) {
      const fallbackOutcome = await this.channelPort.send({
        intentId,
        tenantId,
        channel: 'IN_APP',
        priority: rendered.priority,
        templateKey: rendered.templateKey,
        title: rendered.title,
        body: rendered.body,
        recipientIds,
        metadata: { ...payload, fallbackFromFailedChannels: true },
      });
      deliveries.push(fallbackOutcome);
    }

    const persistedPayload = {
      ...payload,
      title: rendered.title,
      body: rendered.body,
      recipientIds,
      channels: rendered.channels,
      provider: this.channelPort.providerName,
      deliveries,
    };

    await this.withTenantTransaction(tenantId, async (client) => {
      await client.query(
        `INSERT INTO integration.notification_intents (
           id, tenant_id, event_type, priority, template_key, payload, created_at
         ) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)`,
        [
          intentId,
          tenantId,
          input.eventType.trim(),
          rendered.priority,
          rendered.templateKey,
          JSON.stringify(persistedPayload),
          now,
        ],
      );

      if (rendered.priority === 'CRITICAL' || rendered.priority === 'HIGH') {
        await client.query(
          `INSERT INTO audit.audit_records (
             tenant_id, actor_type, actor_id, action, resource_type, resource_id, after_state
           ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
          [
            tenantId,
            toUuidOrNull(actorId) ? 'USER' : 'SYSTEM',
            toUuidOrNull(actorId),
            'NOTIFICATION_DISPATCHED',
            'NotificationIntent',
            intentId,
            JSON.stringify({
              eventType: input.eventType,
              templateKey: rendered.templateKey,
              priority: rendered.priority,
              deliveredCount: deliveries.filter((d) => d.delivered).length,
              totalChannels: deliveries.length,
            }),
          ],
        );
      }
    });

    return {
      id: intentId,
      tenantId,
      eventType: input.eventType.trim(),
      templateKey: rendered.templateKey,
      priority: rendered.priority,
      title: rendered.title,
      body: rendered.body,
      deliveries,
      allDelivered: deliveries.length > 0 && deliveries.every((d) => d.delivered),
      createdAt: now.toISOString(),
    };
  }

  async dispatchFromDomainEvent(
    tenantId: string,
    event: { eventType: string; payload: Record<string, unknown> },
  ): Promise<NotificationIntentDispatchResult | null> {
    const mapped = mapOutboxEventToNotificationIntent(event.eventType, event.payload);
    if (!mapped) {
      return null;
    }

    return this.enqueueAndDispatchIntent(
      tenantId,
      {
        eventType: event.eventType,
        templateKey: mapped.templateKey,
        priority: mapped.priority,
        recipientIds: mapped.recipientIds,
        payload: event.payload,
      },
      'system',
    );
  }

  async listRecentIntents(tenantId: string, limit = 50): Promise<NotificationIntentSummary[]> {
    const safeLimit = Math.min(Math.max(limit, 1), 200);
    return this.withTenantTransaction(tenantId, async (client) => {
      const res = await client.query<{
        id: string;
        tenant_id: string;
        event_type: string;
        priority: NotificationPriority;
        template_key: string;
        payload: Record<string, unknown> | string;
        created_at: Date;
      }>(
        `SELECT id, tenant_id, event_type, priority, template_key, payload, created_at
         FROM integration.notification_intents
         ORDER BY created_at DESC
         LIMIT $1`,
        [safeLimit],
      );

      return res.rows.map((row) => ({
        id: row.id,
        tenantId: row.tenant_id,
        eventType: row.event_type,
        priority: row.priority,
        templateKey: row.template_key,
        payload:
          typeof row.payload === 'string'
            ? (JSON.parse(row.payload) as Record<string, unknown>)
            : (row.payload ?? {}),
        createdAt: new Date(row.created_at).toISOString(),
      }));
    });
  }
}
