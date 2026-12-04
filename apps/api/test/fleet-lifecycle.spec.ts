import {
  classifyDocumentExpiry,
  computeFleetCostProjection,
  isOdometerRegression,
} from '../src/modules/fleet-operations/domain/fleet-cost-and-compliance.policy';

describe('Fleet Lifecycle Domain — Costs, Odometer & Compliance Expiry', () => {
  it('computes exact decimal cost projections without floating-point drift', () => {
    const proj = computeFleetCostProjection({
      currencyCode: 'BRL',
      refuelingAmounts: ['100.1000', '200.2000'],
      refuelingLiters: ['15.500', '34.250'],
      maintenanceAmounts: ['450.7000'],
    });

    expect(proj.fuelCost).toBe('300.3000');
    expect(proj.maintenanceCost).toBe('450.7000');
    expect(proj.totalCost).toBe('751.0000');
    expect(proj.totalLiters).toBe('49.750');
  });

  it('detects odometer regression and classifies document expiry accurately', () => {
    expect(isOdometerRegression(50000, 50200)).toBe(false);
    expect(isOdometerRegression(50000, 49800)).toBe(true);

    const now = new Date('2026-12-03T12:00:00.000Z');
    expect(classifyDocumentExpiry(new Date('2027-06-01T00:00:00.000Z'), now, [30, 15, 7]).state).toBe('VALID');
    expect(classifyDocumentExpiry(new Date('2026-12-20T00:00:00.000Z'), now, [30, 15, 7]).state).toBe('EXPIRING');
    expect(classifyDocumentExpiry(new Date('2026-12-01T00:00:00.000Z'), now, [30, 15, 7]).state).toBe('EXPIRED');
  });
});
