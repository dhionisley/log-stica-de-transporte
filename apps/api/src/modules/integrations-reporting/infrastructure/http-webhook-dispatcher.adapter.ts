import { Injectable } from '@nestjs/common';
import type {
  IWebhookDispatcherPort,
  WebhookDispatchRequest,
  WebhookDispatchResult,
} from '../domain/webhook-dispatcher.port';

export type FetchLike = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<{ ok: boolean; status: number; statusText: string }>;

/**
 * Adaptador HTTP de produção para webhooks assinados de saída (M13 / BILL-08).
 * Usa `fetch` nativo do Node 22 com timeout controlado (AbortSignal.timeout)
 * e cabeçalhos padronizados `X-Transport-Event-Id`, `X-Transport-Event-Type` e `X-Transport-Signature`.
 */
@Injectable()
export class HttpWebhookDispatcherAdapter implements IWebhookDispatcherPort {
  private readonly timeoutMs: number;
  private readonly fetchImpl: FetchLike;

  constructor(options?: { timeoutMs?: number; fetchImpl?: FetchLike }) {
    this.timeoutMs = options?.timeoutMs ?? Number(process.env.WEBHOOK_HTTP_TIMEOUT_MS ?? 8000);
    this.fetchImpl = options?.fetchImpl ?? (globalThis.fetch as unknown as FetchLike);
  }

  async dispatch(request: WebhookDispatchRequest): Promise<WebhookDispatchResult> {
    try {
      const response = await this.fetchImpl(request.endpoint, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'user-agent': 'TransportPlatform-Webhooks/1.0',
          'x-transport-event-id': request.eventId,
          'x-transport-event-type': request.eventType,
          'x-transport-signature': request.signatureHeader,
        },
        body: request.rawPayload,
        signal: AbortSignal.timeout(this.timeoutMs),
      });

      if (response.ok) {
        return {
          success: true,
          httpStatus: response.status,
        };
      }

      return {
        success: false,
        httpStatus: response.status,
        errorMessage: `Webhook target responded HTTP ${response.status} (${response.statusText})`,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown network error';
      return {
        success: false,
        errorMessage: `Webhook dispatch network/timeout failure: ${message}`,
      };
    }
  }
}
