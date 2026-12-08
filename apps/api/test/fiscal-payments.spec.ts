import { SimulatedNfseFiscalAdapter } from '../src/modules/billing/infrastructure/simulated-nfse-fiscal.adapter';
import { SimulatedPixBoletoPaymentAdapter } from '../src/modules/billing/infrastructure/simulated-pix-boleto-payment.adapter';

describe('Fiscal & Payment Provider Adapters Domain (M12)', () => {
  it('verifies HMAC-SHA256 webhook signatures securely and rejects tampered payloads', () => {
    const adapter = new SimulatedPixBoletoPaymentAdapter('super-secret-key-m12');
    const body = JSON.stringify({ providerEventId: 'evt_1', amount: '600.00' });
    const sig = adapter.signPayloadForTesting(body);

    expect(adapter.verifyWebhookSignature(body, sig)).toBe(true);
    expect(adapter.verifyWebhookSignature(body, `sha256=${sig}`)).toBe(true);
    expect(adapter.verifyWebhookSignature(body, 'deadbeef')).toBe(false);
    expect(adapter.verifyWebhookSignature(`${body} `, sig)).toBe(false);
  });

  it('creates PIX and Boleto charges with distinct payment references and issues NFS-e idempotently', async () => {
    const payAdapter = new SimulatedPixBoletoPaymentAdapter('secret');
    const pix = await payAdapter.createCharge({
      tenantId: 't1',
      invoiceId: 'inv1',
      method: 'PIX',
      amount: '1000.00',
      currencyCode: 'BRL',
      expiresAt: new Date(Date.now() + 86_400_000),
    });
    const boleto = await payAdapter.createCharge({
      tenantId: 't1',
      invoiceId: 'inv1',
      method: 'BOLETO',
      amount: '400.00',
      currencyCode: 'BRL',
      expiresAt: new Date(Date.now() + 86_400_000),
    });

    expect(pix.paymentReference).toContain('BR.GOV.BCB.PIX');
    expect(boleto.paymentReference).toContain('23793.38128');

    const fiscalAdapter = new SimulatedNfseFiscalAdapter();
    const first = await fiscalAdapter.issue({
      tenantId: 't1',
      invoiceId: 'inv1',
      idempotencyKey: 'nfse:t1:inv1',
      externalReference: 'ext_inv1',
      totalAmount: '1000.0000',
      currencyCode: 'BRL',
    });
    const replay = await fiscalAdapter.issue({
      tenantId: 't1',
      invoiceId: 'inv1',
      idempotencyKey: 'nfse:t1:inv1',
      externalReference: 'ext_inv1',
      totalAmount: '1000.0000',
      currencyCode: 'BRL',
    });
    expect(first.documentNumber).toBe(replay.documentNumber);
    const status = await fiscalAdapter.getStatus('ext_inv1');
    expect(status.found).toBe(true);
    expect(status.status).toBe('AUTHORIZED');
  });
});
