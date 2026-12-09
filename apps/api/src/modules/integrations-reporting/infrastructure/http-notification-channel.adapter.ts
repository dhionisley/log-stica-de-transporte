import { Injectable } from '@nestjs/common';
import { signOutboundWebhook } from '../domain/integrations-reporting.utils';
import type {
  INotificationChannelPort,
  NotificationDispatchInput,
  NotificationDispatchResult,
} from '../domain/notification-channel.port';

/**
 * Adaptador HTTP para gateway corporativo de notificações (Push FCM/APNs, Email, WhatsApp/SMS).
 * Ativado quando `NOTIFICATION_DISPATCHER_MODE=http` e `NOTIFICATION_GATEWAY_URL` estiver definido.
 */
@Injectable()
export class HttpNotificationChannelAdapter implements INotificationChannelPort {
  readonly providerName = 'HTTP_GATEWAY';
  private readonly gatewayUrl: string;
  private readonly signingKey: string;
  private readonly timeoutMs: number;

  constructor(options?: { gatewayUrl?: string; signingKey?: string; timeoutMs?: number }) {
    this.gatewayUrl = (
      options?.gatewayUrl ??
      process.env.NOTIFICATION_GATEWAY_URL ??
      ''
    ).replace(/\/+$/, '');
    this.signingKey =
      options?.signingKey ??
      process.env.NOTIFICATION_GATEWAY_SIGNING_KEY ??
      'dev-notification-gateway-hmac-key-v1';
    this.timeoutMs = Math.max(
      1000,
      options?.timeoutMs ?? Number(process.env.NOTIFICATION_GATEWAY_TIMEOUT_MS ?? 8000),
    );
  }

  async send(input: NotificationDispatchInput): Promise<NotificationDispatchResult> {
    if (!this.gatewayUrl) {
      return {
        channel: input.channel,
        delivered: false,
        errorMessage: 'NOTIFICATION_GATEWAY_URL is not configured',
      };
    }

    const timestamp = new Date().toISOString();
    const rawPayload = JSON.stringify({
      intentId: input.intentId,
      tenantId: input.tenantId,
      channel: input.channel,
      priority: input.priority,
      templateKey: input.templateKey,
      title: input.title,
      body: input.body,
      recipientIds: input.recipientIds,
      metadata: input.metadata,
    });
    const signature = signOutboundWebhook(this.signingKey, timestamp, rawPayload);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const response = await fetch(`${this.gatewayUrl}/dispatch`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-transport-signature': signature,
          'x-transport-tenant-id': input.tenantId,
          'x-transport-channel': input.channel,
        },
        body: rawPayload,
        signal: controller.signal,
      });

      if (response.ok) {
        const body = (await response.json().catch(() => ({}))) as { messageId?: string };
        return {
          channel: input.channel,
          delivered: true,
          providerMessageId: body.messageId ?? `http-${input.intentId}`,
          httpStatus: response.status,
        };
      }

      return {
        channel: input.channel,
        delivered: false,
        httpStatus: response.status,
        errorMessage: `Notification gateway returned HTTP ${response.status}`,
      };
    } catch (err) {
      return {
        channel: input.channel,
        delivered: false,
        errorMessage: err instanceof Error ? err.message : 'Notification gateway dispatch failed',
      };
    } finally {
      clearTimeout(timer);
    }
  }
}
