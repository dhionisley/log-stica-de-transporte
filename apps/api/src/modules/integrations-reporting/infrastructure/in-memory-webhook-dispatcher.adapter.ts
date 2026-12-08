import { Injectable } from '@nestjs/common';
import type {
  IWebhookDispatcherPort,
  WebhookDispatchRequest,
  WebhookDispatchResult,
} from '../domain/webhook-dispatcher.port';

@Injectable()
export class InMemoryWebhookDispatcherAdapter implements IWebhookDispatcherPort {
  readonly sentRequests: WebhookDispatchRequest[] = [];

  async dispatch(request: WebhookDispatchRequest): Promise<WebhookDispatchResult> {
    this.sentRequests.push(request);
    return { success: true, httpStatus: 200 };
  }
}
