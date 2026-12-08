import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { POSTGRES_POOL } from '../../../common/database/database.module';
import {
  computeWebhookRetryNextAttempt,
  generateScopedApiKey,
  hashApiKey,
  signOutboundWebhook,
} from '../domain/integrations-reporting.utils';
import {
  type IWebhookDispatcherPort,
  WEBHOOK_DISPATCHER_PORT_TOKEN,
} from '../domain/webhook-dispatcher.port';

export interface ApiKeyCreatedDto {
  id: string;
  tenantId: string;
  name: string;
  keyPrefix: string;
  plainKey: string; // Exibido apenas uma vez na criação
  scopes: string[];
  expiresAt?: string;
  createdAt: string;
}

export interface WebhookSubscriptionDto {
  id: string;
  tenantId: string;
  endpoint: string;
  status: string;
  eventFilters: string[];
  maxAttempts: number;
  createdAt: string;
}

export interface WebhookDeliveryDto {
  id: string;
  subscriptionId: string;
  eventId: string;
  eventType: string;
  status: 'PENDING' | 'DELIVERED' | 'RETRY_SCHEDULED' | 'DEAD_LETTER';
  attemptCount: number;
  signatureHeader: string;
  nextAttemptAt?: string;
  lastHttpStatus?: number;
  lastError?: string;
  deliveredAt?: string;
  idempotentReplay: boolean;
}

export class ApiKeyUnauthorizedError extends Error {
  public readonly code = 'INVALID_API_KEY';

  constructor(message = 'API key is invalid, revoked, expired, or lacks required scope') {
    super(message);
    this.name = 'ApiKeyUnauthorizedError';
  }
}

function toUuidOrNull(val?: string | null): string | null {
  if (!val) return null;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val)
    ? val
    : null;
}

@Injectable()
export class PublicIntegrationsService {
  constructor(
    @Inject(POSTGRES_POOL)
    private readonly pool: Pool,
    @Inject(WEBHOOK_DISPATCHER_PORT_TOKEN)
    private readonly dispatcher: IWebhookDispatcherPort,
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

  async createApiKey(
    tenantId: string,
    dto: { name: string; scopes: string[]; expiresAt?: Date | string },
    actorId = 'system',
  ): Promise<ApiKeyCreatedDto> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const { plainKey, keyPrefix, keyHash } = generateScopedApiKey();
      const id = randomUUID();
      const now = new Date();
      const expiresAt = dto.expiresAt ? new Date(dto.expiresAt) : null;

      await client.query(
        `INSERT INTO integration.api_keys (
           id, tenant_id, name, key_prefix, key_hash, scopes, status,
           expires_at, created_by, created_at
         ) VALUES ($1,$2,$3,$4,$5,$6::jsonb,'ACTIVE',$7,$8,$9)`,
        [
          id,
          tenantId,
          dto.name.trim(),
          keyPrefix,
          keyHash,
          JSON.stringify(dto.scopes),
          expiresAt,
          toUuidOrNull(actorId),
          now,
        ],
      );

      await client.query(
        `INSERT INTO audit.audit_records (
           tenant_id, actor_type, actor_id, action, resource_type, resource_id, after_state
         ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
        [
          tenantId,
          'USER',
          toUuidOrNull(actorId),
          'PUBLIC_API_KEY_CREATED',
          'ApiKey',
          id,
          JSON.stringify({ name: dto.name.trim(), keyPrefix, scopes: dto.scopes }),
        ],
      );

      return {
        id,
        tenantId,
        name: dto.name.trim(),
        keyPrefix,
        plainKey,
        scopes: [...dto.scopes],
        expiresAt: expiresAt?.toISOString(),
        createdAt: now.toISOString(),
      };
    });
  }

  async revokeApiKey(tenantId: string, apiKeyId: string, actorId = 'system'): Promise<void> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const now = new Date();
      await client.query(
        `UPDATE integration.api_keys SET status = 'REVOKED', revoked_at = $1 WHERE id = $2`,
        [now, apiKeyId],
      );
      await client.query(
        `INSERT INTO audit.audit_records (
           tenant_id, actor_type, actor_id, action, resource_type, resource_id, after_state
         ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
        [
          tenantId,
          'USER',
          toUuidOrNull(actorId),
          'PUBLIC_API_KEY_REVOKED',
          'ApiKey',
          apiKeyId,
          JSON.stringify({ status: 'REVOKED' }),
        ],
      );
    });
  }

  async authenticateApiKey(
    tenantId: string,
    plainKey: string,
    requiredScope: string,
    now: Date = new Date(),
  ): Promise<{ apiKeyId: string; scopes: string[] }> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const keyHash = hashApiKey(plainKey);
      const res = await client.query<{
        id: string;
        scopes: string[] | string;
        status: string;
        expires_at: Date | null;
      }>(
        `SELECT id, scopes, status, expires_at FROM integration.api_keys WHERE key_hash = $1`,
        [keyHash],
      );

      const row = res.rows[0];
      if (!row || row.status !== 'ACTIVE') {
        throw new ApiKeyUnauthorizedError();
      }
      if (row.expires_at && new Date(row.expires_at).getTime() <= now.getTime()) {
        throw new ApiKeyUnauthorizedError('API key has expired');
      }

      const scopes: string[] = Array.isArray(row.scopes)
        ? row.scopes
        : (JSON.parse(row.scopes) as string[]);
      if (!scopes.includes(requiredScope) && !scopes.includes('*')) {
        throw new ApiKeyUnauthorizedError(`Missing required scope "${requiredScope}"`);
      }

      await client.query(`UPDATE integration.api_keys SET last_used_at = $1 WHERE id = $2`, [
        now,
        row.id,
      ]);

      return { apiKeyId: row.id, scopes };
    });
  }

  async createWebhookSubscription(
    tenantId: string,
    dto: {
      endpoint: string;
      secretReference: string;
      eventFilters: string[];
      maxAttempts?: number;
    },
    actorId = 'system',
  ): Promise<WebhookSubscriptionDto> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const id = randomUUID();
      const now = new Date();
      const maxAttempts = dto.maxAttempts ?? 5;

      await client.query(
        `INSERT INTO integration.webhook_subscriptions (
           id, tenant_id, endpoint, secret_reference, status, event_filters,
           max_attempts, version, created_by, created_at, updated_at
         ) VALUES ($1,$2,$3,$4,'ACTIVE',$5::jsonb,$6,1,$7,$8,$8)`,
        [
          id,
          tenantId,
          dto.endpoint.trim(),
          dto.secretReference,
          JSON.stringify(dto.eventFilters),
          maxAttempts,
          toUuidOrNull(actorId),
          now,
        ],
      );

      return {
        id,
        tenantId,
        endpoint: dto.endpoint.trim(),
        status: 'ACTIVE',
        eventFilters: [...dto.eventFilters],
        maxAttempts,
        createdAt: now.toISOString(),
      };
    });
  }

  /**
   * Despacha um evento para todas as assinaturas ativas compatíveis com assinatura HMAC-SHA256,
   * deduplicação idempotente por (subscription_id, event_id) e retry exponencial até DEAD_LETTER.
   */
  async dispatchSignedEvent(
    tenantId: string,
    event: {
      eventId: string;
      eventType: string;
      payload: Record<string, unknown>;
    },
    now: Date = new Date(),
  ): Promise<WebhookDeliveryDto[]> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const subsRes = await client.query<{
        id: string;
        endpoint: string;
        secret_reference: string;
        event_filters: string[] | string;
        max_attempts: number;
      }>(
        `SELECT id, endpoint, secret_reference, event_filters, max_attempts
         FROM integration.webhook_subscriptions
         WHERE status = 'ACTIVE'`,
      );

      const rawPayload = JSON.stringify({
        eventId: event.eventId,
        eventType: event.eventType,
        tenantId,
        occurredAt: now.toISOString(),
        data: event.payload,
      });

      const results: WebhookDeliveryDto[] = [];

      for (const sub of subsRes.rows) {
        const filters: string[] = Array.isArray(sub.event_filters)
          ? sub.event_filters
          : (JSON.parse(sub.event_filters) as string[]);
        if (filters.length > 0 && !filters.includes('*') && !filters.includes(event.eventType)) {
          continue;
        }

        // Verifica se já existe entrega para (subscription_id, event_id)
        const existingRes = await client.query<{
          id: string;
          status: 'PENDING' | 'DELIVERED' | 'RETRY_SCHEDULED' | 'DEAD_LETTER';
          attempt_count: number;
          signature_header: string;
          next_attempt_at: Date | null;
          last_http_status: number | null;
          last_error: string | null;
          delivered_at: Date | null;
        }>(
          `SELECT id, status, attempt_count, signature_header, next_attempt_at,
                  last_http_status, last_error, delivered_at
           FROM integration.webhook_deliveries
           WHERE subscription_id = $1 AND event_id = $2`,
          [sub.id, event.eventId],
        );

        const existing = existingRes.rows[0];
        if (existing && (existing.status === 'DELIVERED' || existing.status === 'DEAD_LETTER')) {
          results.push({
            id: existing.id,
            subscriptionId: sub.id,
            eventId: event.eventId,
            eventType: event.eventType,
            status: existing.status,
            attemptCount: Number(existing.attempt_count),
            signatureHeader: existing.signature_header,
            nextAttemptAt: existing.next_attempt_at?.toISOString(),
            lastHttpStatus: existing.last_http_status ?? undefined,
            lastError: existing.last_error ?? undefined,
            deliveredAt: existing.delivered_at?.toISOString(),
            idempotentReplay: true,
          });
          continue;
        }

        const deliveryId = existing?.id ?? randomUUID();
        const attemptCount = (existing ? Number(existing.attempt_count) : 0) + 1;
        const signatureHeader = signOutboundWebhook(
          sub.secret_reference,
          now.toISOString(),
          rawPayload,
        );

        const dispatchRes = await this.dispatcher.dispatch({
          endpoint: sub.endpoint,
          eventId: event.eventId,
          eventType: event.eventType,
          signatureHeader,
          rawPayload,
        });

        let status: 'DELIVERED' | 'RETRY_SCHEDULED' | 'DEAD_LETTER' = 'DELIVERED';
        let nextAttemptAt: Date | null = null;
        let deliveredAt: Date | null = null;

        if (dispatchRes.success) {
          status = 'DELIVERED';
          deliveredAt = now;
        } else if (attemptCount >= Number(sub.max_attempts)) {
          status = 'DEAD_LETTER';
        } else {
          status = 'RETRY_SCHEDULED';
          nextAttemptAt = computeWebhookRetryNextAttempt(attemptCount, now);
        }

        if (!existing) {
          await client.query(
            `INSERT INTO integration.webhook_deliveries (
               id, tenant_id, subscription_id, event_id, event_type, payload,
               signature_header, status, attempt_count, next_attempt_at,
               last_http_status, last_error, delivered_at, created_at, updated_at
             ) VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9,$10,$11,$12,$13,$14,$14)`,
            [
              deliveryId,
              tenantId,
              sub.id,
              event.eventId,
              event.eventType,
              JSON.stringify(event.payload),
              signatureHeader,
              status,
              attemptCount,
              nextAttemptAt,
              dispatchRes.httpStatus ?? null,
              dispatchRes.errorMessage ?? null,
              deliveredAt,
              now,
            ],
          );
        } else {
          await client.query(
            `UPDATE integration.webhook_deliveries
             SET signature_header = $1, status = $2, attempt_count = $3,
                 next_attempt_at = $4, last_http_status = $5, last_error = $6,
                 delivered_at = $7, updated_at = $8
             WHERE id = $9`,
            [
              signatureHeader,
              status,
              attemptCount,
              nextAttemptAt,
              dispatchRes.httpStatus ?? null,
              dispatchRes.errorMessage ?? null,
              deliveredAt,
              now,
              deliveryId,
            ],
          );
        }

        results.push({
          id: deliveryId,
          subscriptionId: sub.id,
          eventId: event.eventId,
          eventType: event.eventType,
          status,
          attemptCount,
          signatureHeader,
          nextAttemptAt: nextAttemptAt?.toISOString(),
          lastHttpStatus: dispatchRes.httpStatus,
          lastError: dispatchRes.errorMessage,
          deliveredAt: deliveredAt?.toISOString(),
          idempotentReplay: false,
        });
      }

      return results;
    });
  }
}
