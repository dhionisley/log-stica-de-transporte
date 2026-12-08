export type PaymentChargeMethod = 'PIX' | 'BOLETO';

export interface CreateChargeProviderRequest {
  tenantId: string;
  invoiceId: string;
  method: PaymentChargeMethod;
  amount: string;
  currencyCode: string;
  expiresAt: Date;
}

export interface CreateChargeProviderResponse {
  provider: string;
  providerChargeId: string;
  status: 'ACTIVE' | 'PENDING';
  paymentReference: string; // QR/EMV para PIX ou linha digitável para BOLETO
  expiresAt: Date;
}

export interface ProviderChargeStatusResponse {
  providerChargeId: string;
  status: 'PENDING' | 'ACTIVE' | 'PAID' | 'EXPIRED' | 'CANCELLED';
}

/**
 * BILL-07 & BILL-08: Abstração de gateway de pagamentos (PIX/Boleto) + verificação HMAC de webhooks.
 */
export interface IPaymentProviderPort {
  readonly providerName: string;
  createCharge(request: CreateChargeProviderRequest): Promise<CreateChargeProviderResponse>;
  cancelCharge(providerChargeId: string): Promise<{ cancelled: boolean }>;
  getCharge(providerChargeId: string): Promise<ProviderChargeStatusResponse>;
  verifyWebhookSignature(rawBody: string, signatureHeader: string): boolean;
}

export const PAYMENT_PROVIDER_PORT_TOKEN = Symbol('IPaymentProviderPort');
