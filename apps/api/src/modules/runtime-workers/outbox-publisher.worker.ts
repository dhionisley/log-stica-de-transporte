import { Inject, Injectable, Optional, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import type { Pool } from 'pg';
import { POSTGRES_POOL } from '../../common/database/database.module';
import { PostgresOutboxRepository } from '../outbox/infrastructure/postgres-outbox.repository';
import { RealtimeEventBusService } from '../operations-center/application/realtime-event-bus.service';
import { buildRealtimeEnvelope } from '../operations-center/domain/realtime-channel';
import { PublicIntegrationsService } from '../integrations-reporting/application/public-integrations.service';
import { NotificationDispatcherService } from '../integrations-reporting/application/notification-dispatcher.service';

export interface OutboxBatchResult {
  tenantId: string;
  claimedCount: number;
  publishedCount: number;
  realtimeBroadcastCount: number;
  webhookDeliveriesAttempted: number;
  notificationsDispatched: number;
}

/**
 * Worker de drenagem do Transactional Outbox (`integration.outbox_events`):
 * 1. Reivindica pendências com `FOR UPDATE SKIP LOCKED` dentro do contexto RLS do tenant;
 * 2. Faz broadcast realtime no `RealtimeEventBusService` (tópico `tenant:<id>:operations.overview`
 *    + tópicos específicos `trip.<id>` / `emergency.<id>` quando presentes no payload);
 * 3. Despacha webhooks assinados de saída via `PublicIntegrationsService.dispatchSignedEvent`;
 * 4. Marca o evento como publicado atomicamente na mesma transação.
 */
@Injectable()
export class OutboxPublisherWorker implements OnModuleInit, OnModuleDestroy {
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private isPolling = false;

  constructor(
    @Inject(POSTGRES_POOL)
    private readonly pool: Pool,
    private readonly outboxRepository: PostgresOutboxRepository,
    private readonly realtimeEventBus: RealtimeEventBusService,
    private readonly publicIntegrationsService: PublicIntegrationsService,
    @Optional() private readonly notificationDispatcher?: NotificationDispatcherService,
  ) {}

  onModuleInit(): void {
    if (process.env.OUTBOX_WORKER_ENABLED !== 'true') {
      return;
    }
    const intervalMs = Math.max(500, Number(process.env.OUTBOX_POLL_INTERVAL_MS ?? 2000));
    this.pollTimer = setInterval(() => {
      void this.pollAllActiveTenants();
    }, intervalMs);
    this.pollTimer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  async pollAllActiveTenants(): Promise<void> {
    if (this.isPolling) return;
    this.isPolling = true;
    try {
      const res = await this.pool.query<{ id: string }>(
        `SELECT id FROM platform.tenants WHERE status IN ('PROVISIONED', 'ACTIVE')`,
      );
      for (const row of res.rows) {
        await this.processPendingForTenant(row.id, 50);
      }
    } catch {
      // Erros transitórios de polling não derrubam o processo da API
    } finally {
      this.isPolling = false;
    }
  }

  async processPendingForTenant(tenantId: string, limit = 50): Promise<OutboxBatchResult> {
    const client = await this.pool.connect();
    let claimedCount = 0;
    let publishedCount = 0;
    let realtimeBroadcastCount = 0;
    let webhookDeliveriesAttempted = 0;
    let notificationsDispatched = 0;

    const claimedEvents: Array<{
      eventId: string;
      eventType: string;
      aggregateType: string;
      aggregateId: string;
      aggregateVersion: number;
      payload: Record<string, unknown>;
      occurredAt: Date;
    }> = [];

    try {
      await client.query('BEGIN');
      await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId]);

      const pending = await this.outboxRepository.claimPending(client, limit);
      claimedCount = pending.length;

      const now = new Date();
      for (const evt of pending) {
        const marked = await this.outboxRepository.markPublished(client, evt.eventId, now);
        if (marked) {
          publishedCount++;
          claimedEvents.push({
            eventId: evt.eventId,
            eventType: evt.eventType,
            aggregateType: evt.aggregateType,
            aggregateId: evt.aggregateId,
            aggregateVersion: evt.aggregateVersion,
            payload: (evt.payload ?? {}) as Record<string, unknown>,
            occurredAt: evt.occurredAt,
          });
        }
      }

      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }

    // Após o commit seguro da marcação do Outbox, propaga realtime e webhooks assinados
    for (const evt of claimedEvents) {
      const overviewTopic = `tenant:${tenantId}:operations.overview`;
      const envelope = buildRealtimeEnvelope({
        type: evt.eventType,
        resourceType: evt.aggregateType,
        resourceId: evt.aggregateId,
        resourceVersion: evt.aggregateVersion,
        data: {
          outboxEventId: evt.eventId,
          ...evt.payload,
        },
        now: evt.occurredAt,
      });
      this.realtimeEventBus.publish(overviewTopic, envelope);
      realtimeBroadcastCount++;

      const tripId = typeof evt.payload.tripId === 'string' ? evt.payload.tripId : undefined;
      if (tripId) {
        this.realtimeEventBus.publish(
          `tenant:${tenantId}:trip.${tripId}`,
          buildRealtimeEnvelope({
            type: evt.eventType,
            resourceType: 'Trip',
            resourceId: tripId,
            resourceVersion: evt.aggregateVersion,
            data: evt.payload,
            now: evt.occurredAt,
          }),
        );
        realtimeBroadcastCount++;
      }

      const emergencyId =
        typeof evt.payload.emergencyId === 'string' ? evt.payload.emergencyId : undefined;
      if (emergencyId) {
        this.realtimeEventBus.publish(
          `tenant:${tenantId}:emergency.${emergencyId}`,
          buildRealtimeEnvelope({
            type: evt.eventType,
            resourceType: 'Emergency',
            resourceId: emergencyId,
            resourceVersion: evt.aggregateVersion,
            data: evt.payload,
            now: evt.occurredAt,
          }),
        );
        realtimeBroadcastCount++;
      }

      const deliveries = await this.publicIntegrationsService.dispatchSignedEvent(tenantId, {
        eventId: evt.eventId,
        eventType: evt.eventType,
        payload: evt.payload,
      });
      webhookDeliveriesAttempted += deliveries.length;

      if (this.notificationDispatcher) {
        const notif = await this.notificationDispatcher.dispatchFromDomainEvent(tenantId, {
          eventType: evt.eventType,
          payload: evt.payload,
        });
        if (notif) {
          notificationsDispatched++;
        }
      }
    }

    return {
      tenantId,
      claimedCount,
      publishedCount,
      realtimeBroadcastCount,
      webhookDeliveriesAttempted,
      notificationsDispatched,
    };
  }
}
