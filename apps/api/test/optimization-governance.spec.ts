import {
  OptimizationPolicy,
  OptimizationPolicyValidationError,
} from '../src/modules/planning/domain/optimization-policy.entity';
import { TravelTimeMatrix } from '../src/modules/planning/domain/travel-time-matrix.entity';
import { HaversineRoutingProviderAdapter } from '../src/modules/planning/infrastructure/haversine-routing-provider.adapter';

describe('Optimization Policies & Travel-Time Matrix Domain (M10.1)', () => {
  const tenantId = '11111111-1111-4111-8111-111111111111';

  it('creates a valid optimization policy with defaults and monotonic stability penalties', () => {
    const policy = OptimizationPolicy.create({
      tenantId,
      policyVersion: 1,
      isActive: true,
    });

    expect(policy.policyName).toBe('DEFAULT');
    expect(policy.policyVersion).toBe(1);
    expect(policy.isActive).toBe(true);
    expect(policy.getStabilityPenaltyForTripStatus('PLANNED')).toBeLessThan(
      policy.getStabilityPenaltyForTripStatus('CONFIRMED'),
    );
    expect(policy.getStabilityPenaltyForTripStatus('CONFIRMED')).toBeLessThan(
      policy.getStabilityPenaltyForTripStatus('IN_PROGRESS'),
    );
  });

  it('rejects non-monotonic stability penalties (IN_PROGRESS < PLANNED)', () => {
    expect(() =>
      OptimizationPolicy.create({
        tenantId,
        policyVersion: 1,
        stabilityPenalties: {
          PLANNED: 50,
          CONFIRMED: 20,
          DISPATCHED: 100,
          IN_PROGRESS: 200,
        },
      }),
    ).toThrow(OptimizationPolicyValidationError);
  });

  it('rejects negative objective weights and non-safety top lexicographic priority', () => {
    expect(() =>
      OptimizationPolicy.create({
        tenantId,
        policyVersion: 1,
        weights: { delay: -1 },
      }),
    ).toThrow(OptimizationPolicyValidationError);

    expect(() =>
      OptimizationPolicy.create({
        tenantId,
        policyVersion: 1,
        lexicographicPriorities: ['FLEET_EFFICIENCY', 'FEASIBILITY_SAFETY'],
      }),
    ).toThrow(OptimizationPolicyValidationError);
  });

  it('computes deterministic Haversine travel-time matrix independent of input order and detects TTL staleness', async () => {
    const adapter = new HaversineRoutingProviderAdapter();
    const pA = { pointId: 'A', latitude: -23.55052, longitude: -46.633308 };
    const pB = { pointId: 'B', latitude: -23.561414, longitude: -46.655881 };

    const hashAB = TravelTimeMatrix.computeInputHash([pA, pB], adapter.providerName, adapter.trafficContext);
    const hashBA = TravelTimeMatrix.computeInputHash([pB, pA], adapter.providerName, adapter.trafficContext);
    expect(hashAB).toBe(hashBA);

    const computed = await adapter.computeMatrix([pA, pB]);
    const now = new Date('2026-12-07T10:00:00.000Z');
    const matrix = TravelTimeMatrix.create({
      tenantId,
      points: [pA, pB],
      provider: computed.provider,
      trafficContext: computed.trafficContext,
      entries: computed.entries,
      ttlSeconds: 300,
      now,
    });

    const legAB = matrix.getLeg('A', 'B');
    const legAA = matrix.getLeg('A', 'A');
    expect(legAA?.distanceMeters).toBe(0);
    expect(legAB).toBeDefined();
    expect(legAB!.distanceMeters).toBeGreaterThan(2500);
    expect(legAB!.durationSeconds).toBeGreaterThan(200);

    expect(matrix.isFresh(new Date('2026-12-07T10:04:59.000Z'))).toBe(true);
    expect(matrix.isFresh(new Date('2026-12-07T10:05:00.000Z'))).toBe(false);
  });
});
