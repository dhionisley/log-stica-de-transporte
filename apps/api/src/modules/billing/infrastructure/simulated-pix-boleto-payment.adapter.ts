import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type {
  CreateChargeProviderRequest,
  CreateChargeProviderResponse,
  IPaymentProviderPort,
  ProviderChargeStatusResponse,
} from '../domain/payment-provider.port';

/**
 * Adaptador inicial PIX / Boleto com assinatura HMAC-SHA256 verificada via timingSafeEqual (BILL-07 / BILL-08).
 */
@Injectable()
export class SimulatedPixBoletoPaymentAdapter implements IPaymentProviderPort {
  readonly providerName = 'SIMULATED_PAYMENTS_V1';
  private readonly webhookSecret: string;
  private readonly charges = new Map<
    string,
    { status: 'PENDING' | 'ACTIVE' | 'PAID' | 'EXPIRED' | 'CANCELLED' }
  >();

  constructor(webhookSecret?: string) {
    this.webhookSecret =
      webhookSecret ??
      process.env.PAYMENTS_WEBHOOK_SECRET ??
      'dev-payments-webhook-secret-v1';
  }

  async createCharge(request: CreateChargeProviderRequest): Promise<CreateChargeProviderResponse> {
    const chargeId = `chg_${request.method.toLowerCase()}_${randomUUID().slice(0, 12)}`;
    const paymentReference =
      request.method === 'PIX'
        ? `00020126580014BR.GOV.BCB.PIX0136${chargeId}5204000053039865406${request.amount}5802BR`
        : `23793.38128 60000.000003 00000.000401 1 ${chargeId.slice(-10)}`;

    this.charges.set(chargeId, { status: 'ACTIVE' });

    return {
      provider: this.providerName,
      providerChargeId: chargeId,
      status: 'ACTIVE',
      paymentReference,
      expiresAt: request.expiresAt,
    };
  }

  async cancelCharge(providerChargeId: string): Promise<{ cancelled: boolean }> {
    const found = this.charges.get(providerChargeId);
    if (!found) return { cancelled: false };
    found.status = 'CANCELLED';
    return { cancelled: true };
  }

  async getCharge(providerChargeId: string): Promise<ProviderChargeStatusResponse> {
    const found = this.charges.get(providerChargeId);
    return {
      providerChargeId,
      status: found?.status ?? 'ACTIVE',
    };
  }

  signPayloadForTesting(rawBody: string): string {
    return createHmac('sha256', this.webhookSecret).update(rawBody).digest('hex');
  }

  verifyWebhookSignature(rawBody: string, signatureHeader: string): boolean {
    if (!signatureHeader) return false;
    const expected = createHmac('sha256', this.webhookSecret).update(rawBody).digest('hex');
    const cleanSig = signatureHeader.replace(/^sha256=/i, '').trim();
    if (cleanSig.length !== expected.length) return false;
    try {
      return timingSafeEqual(Buffer.from(cleanSig, 'utf8'), Buffer.from(expected, 'utf8'));
    } catch {
      return false;
    }
  }
}
