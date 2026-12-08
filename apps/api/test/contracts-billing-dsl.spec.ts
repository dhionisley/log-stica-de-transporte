import { MoneyDecimal } from '../src/modules/billing/domain/money-decimal.vo';
import { BillingRule, ContractVersion } from '../src/modules/billing/domain/contract.entity';
import { BillingRuleEvaluator } from '../src/modules/billing/domain/billing-rule-evaluator.service';
import { BillingDomainError } from '../src/modules/billing/domain/billing.types';

describe('Versioned Commercial Contracts & Controlled Billing DSL (M11.1)', () => {
  const tenantId = '11111111-1111-4111-8111-111111111111';
  const contractId = '22222222-2222-4222-8222-222222222222';
  const clientId = '33333333-3333-4333-8333-333333333333';

  it('performs exact BigInt monetary arithmetic without floating-point drift and explicit rounding provenance', () => {
    const a = MoneyDecimal.parse('0.10');
    const b = MoneyDecimal.parse('0.20');
    expect(a.add(b).toFixed(2)).toBe('0.30');

    // 1.005 * 1 = 1.00500000 -> HALF_UP = 1.01, HALF_EVEN = 1.00
    const qty = MoneyDecimal.parse('1.005');
    const price = MoneyDecimal.parse('1.00');
    const halfUp = qty.multiplyWithProvenance(price, 'HALF_UP', 2);
    const halfEven = qty.multiplyWithProvenance(price, 'HALF_EVEN', 2);

    expect(halfUp.unroundedIntermediate).toBe('1.00500000');
    expect(halfUp.rounded.toFixed(2)).toBe('1.01');
    expect(halfEven.rounded.toFixed(2)).toBe('1.00');
  });

  it('evaluates COMPOSITE rule (base per trip + per passenger + excess km) with full provenance', () => {
    const version = ContractVersion.create({
      tenantId,
      contractId,
      versionNumber: 1,
      validFrom: new Date('2026-01-01T00:00:00.000Z'),
      currencyCode: 'BRL',
      roundingMode: 'HALF_UP',
    });

    const composite = BillingRule.create({
      tenantId,
      contractVersionId: version.id,
      ruleCode: 'VAN_COMPOSITE_STD',
      ruleType: 'COMPOSITE',
      priority: 10,
      parameters: {
        description: 'Tarifa composta Van: base + passageiro + km excedente acima de 20 km',
        conditions: { vehicleCategories: ['VAN'] },
        components: [
          { componentCode: 'BASE', ruleType: 'PER_TRIP', unitPrice: '150.00' },
          { componentCode: 'PAX', ruleType: 'PER_PASSENGER', unitPrice: '12.50' },
          {
            componentCode: 'EXCESS_KM',
            ruleType: 'PER_KM',
            unitPrice: '3.75',
            conditions: { distanceSource: 'ACTUAL', includedKm: '20.00' },
          },
        ],
      },
    });

    version.addRule(composite);
    version.activate('actor-1');

    // Após ativar, qualquer tentativa de mutar a versão é bloqueada (CONTRACT_VERSION_IMMUTABLE)
    expect(() =>
      version.addRule(
        BillingRule.create({
          tenantId,
          contractVersionId: version.id,
          ruleCode: 'EXTRA',
          ruleType: 'FIXED',
          parameters: { unitPrice: '10.00' },
        }),
      ),
    ).toThrow(BillingDomainError);

    const items = BillingRuleEvaluator.evaluateFact(version, {
      sourceType: 'TRIP',
      sourceId: '44444444-4444-4444-8444-444444444444',
      occurredAt: new Date('2026-02-10T08:00:00.000Z'),
      clientCompanyId: clientId,
      vehicleCategory: 'VAN',
      transportedPassengers: 14,
      plannedDistanceKm: '25.00',
      actualDistanceKm: '32.40', // 12.40 km excedentes * 3.75 = 46.50
      durationMinutes: 45,
    });

    expect(items).toHaveLength(1);
    // 150.00 + (14 * 12.50 = 175.00) + (12.40 * 3.75 = 46.50) = 371.50
    expect(items[0].amount).toBe('371.5000');
    expect(items[0].calculationSnapshot.components).toHaveLength(3);
    expect(items[0].calculationSnapshot.components[2].quantity).toBe('12.4000');
    expect(items[0].calculationSnapshot.components[2].distanceSource).toBe('ACTUAL');
    expect(items[0].calculationSnapshot.components[2].amount).toBe('46.5000');
  });

  it('rejects disallowed DSL fields (arbitrary code/expressions) and blocks ambiguous competing rules on activate', () => {
    expect(() =>
      BillingRule.create({
        tenantId,
        contractVersionId: '55555555-5555-4555-8555-555555555555',
        ruleCode: 'UNSAFE',
        ruleType: 'PER_TRIP',
        parameters: {
          unitPrice: '100.00',
          // @ts-expect-error campo arbitrário proibido na DSL
          formula: 'passengers * 999',
        },
      }),
    ).toThrow(BillingDomainError);

    const version = ContractVersion.create({
      tenantId,
      contractId,
      versionNumber: 1,
      validFrom: new Date('2026-01-01T00:00:00.000Z'),
    });

    version.addRule(
      BillingRule.create({
        tenantId,
        contractVersionId: version.id,
        ruleCode: 'RULE_A',
        ruleType: 'PER_PASSENGER',
        priority: 10,
        parameters: { unitPrice: '10.00', conditions: { vehicleCategories: ['VAN', 'BUS'] } },
      }),
    );
    version.addRule(
      BillingRule.create({
        tenantId,
        contractVersionId: version.id,
        ruleCode: 'RULE_B',
        ruleType: 'PER_PASSENGER',
        priority: 10,
        parameters: { unitPrice: '12.00', conditions: { vehicleCategories: ['BUS'] } },
      }),
    );

    let thrownCode: string | undefined;
    try {
      version.activate();
    } catch (err) {
      if (err instanceof BillingDomainError) thrownCode = err.code;
    }
    expect(thrownCode).toBe('AMBIGUOUS_BILLING_RULES');
  });
});
