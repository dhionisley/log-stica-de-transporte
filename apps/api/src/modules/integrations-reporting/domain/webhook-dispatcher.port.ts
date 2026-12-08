export interface WebhookDispatchRequest {
  endpoint: string;
  eventId: string;
  eventType: string;
  signatureHeader: string;
  rawPayload: string;
}

export interface WebhookDispatchResult {
  success: boolean;
  httpStatus?: number;
  errorMessage?: string;
}

export interface IWebhookDispatcherPort {
  dispatch(request: WebhookDispatchRequest): Promise<WebhookDispatchResult>;
}

export const WEBHOOK_DISPATCHER_PORT_TOKEN = Symbol('IWebhookDispatcherPort');
