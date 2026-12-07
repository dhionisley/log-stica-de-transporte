import {
  ContingencyPlan,
  computeBreakdownRecommendation,
} from '../src/modules/safety/domain/contingency-plan.entity';
import { SafetyDomainError } from '../src/modules/safety/domain/safety.types';

describe('Breakdown Contingency & Human-in-the-Loop Domain', () => {
  it('selects best-fit single vehicle (REPLACE_VEHICLE), multi-vehicle split (SPLIT_TRIP), or MANUAL_INTERVENTION', () => {
    const recSingle = computeBreakdownRecommendation(12, [
      { vehicleId: 'v1', fleetCode: 'VAN-15', capacity: 15 },
      { vehicleId: 'v2', fleetCode: 'BUS-40', capacity: 40 },
    ]);
    expect(recSingle.strategy).toBe('REPLACE_VEHICLE');
    expect(recSingle.allocations).toHaveLength(1);
    expect(recSingle.allocations[0].vehicleId).toBe('v1');

    const recSplit = computeBreakdownRecommendation(18, [
      { vehicleId: 'v1', fleetCode: 'VAN-10', capacity: 10 },
      { vehicleId: 'v2', fleetCode: 'VAN-12', capacity: 12 },
    ]);
    expect(recSplit.strategy).toBe('SPLIT_TRIP');
    expect(recSplit.allocations).toHaveLength(2);
    expect(recSplit.allocations[0].allocatedSeats + recSplit.allocations[1].allocatedSeats).toBe(18);

    const recManual = computeBreakdownRecommendation(30, [
      { vehicleId: 'v1', fleetCode: 'VAN-10', capacity: 10 },
    ]);
    expect(recManual.strategy).toBe('MANUAL_INTERVENTION');
    expect(recManual.allocations).toHaveLength(0);
  });

  it('blocks contingency execution prior to explicit human approval', () => {
    const plan = ContingencyPlan.createRecommended({
      tenantId: 't1',
      tripId: 'trip-1',
      brokenVehicleId: 'v-broken',
      activePassengerCount: 10,
      recommendation: computeBreakdownRecommendation(10, [
        { vehicleId: 'v-rep', fleetCode: 'VAN-15', capacity: 15 },
      ]),
    });

    expect(plan.status).toBe('RECOMMENDED');
    expect(() => plan.markExecuted()).toThrow(SafetyDomainError);

    plan.approve('op-1');
    expect(plan.status).toBe('APPROVED');

    plan.markExecuted();
    expect(plan.status).toBe('EXECUTED');
    expect(plan.executedAt).toBeDefined();
  });
});
