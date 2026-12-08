import {
  BillingCycle,
  computePreInvoiceTotals,
} from '../src/modules/billing/domain/billing-cycle.entity';
import { BillingDomainError } from '../src/modules/billing/domain/billing.types';

describe('Billing Cycles, Pre-Invoice Totals & Adjustments Domain (M11.2)', () => {
  const tenantId = '11111111-1111-4111-8111-111111111111';
  const clientId = '22222222-2222-4222-8222-222222222222';
  const contractId = '33333333-3333-4333-8333-333333333333';

  it('rejects invalid billing cycle period where periodEnd <= periodStart', () => {
    const start = new Date('2026-12-01T00:00:00.000Z');
    expect(() =>
      BillingCycle.create({
        tenantId,
        clientCompanyId: clientId,
        contractId,
        periodStart: start,
        periodEnd: start,
      }),
    ).toThrow(BillingDomainError);
  });

  it('computes exact BigInt pre-invoice totals excluding EXCLUDED items and applying append-only adjustments', () => {
    const totals = computePreInvoiceTotals(
      [
        { amount: '250.3500', status: 'APPROVED' },
        { amount: '149.6500', status: 'DISPUTED' },
        { amount: '999.9900', status: 'EXCLUDED' },
      ],
      [
        { amount: '-25.5000' },
        { amount: '5.5000' },
      ],
    );

    expect(totals.subtotal).toBe('400.0000');
    expect(totals.adjustments).toBe('-20.0000');
    expect(totals.total).toBe('380.0000');
  });

  it('transitions BillingCycle lifecycle cleanly through REVIEW -> PARTIAL -> CLOSED and blocks recalculation after CLOSED', () => {
    const cycle = BillingCycle.create({
      tenantId,
      clientCompanyId: clientId,
      contractId,
      periodStart: new Date('2026-12-01T00:00:00.000Z'),
      periodEnd: new Date('2027-01-01T00:00:00.000Z'),
    });

    cycle.markReview();
    expect(cycle.status).toBe('REVIEW');
    cycle.markPartial();
    expect(cycle.status).toBe('PARTIAL');
    cycle.markClosed();
    expect(cycle.status).toBe('CLOSED');

    expect(() => cycle.markReview()).toThrow(BillingDomainError);
  });
});
