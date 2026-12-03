import { RoutePlan } from '../src/modules/planning/domain/route-plan.entity';
import { PlanningSnapshot } from '../src/modules/planning/domain/planning-snapshot.entity';
import { OptimizationRecommendation } from '../src/modules/planning/domain/optimization-recommendation.entity';
import { DeterministicOptimizerAdapter } from '../src/modules/planning/domain/deterministic-optimizer.adapter';
import { PlanningDomainError } from '../src/modules/planning/domain/planning.types';
import { Driver } from '../src/modules/workforce/domain/driver.entity';
import { Vehicle } from '../src/modules/fleet/domain/vehicle.entity';

describe('Planning, Route Plans & Human-in-the-Loop Optimizer Domain', () => {
  const tenantId = '00000000-0000-0000-0000-000000000001';
  const tripId = '00000000-0000-0000-0000-000000000010';
  const futureExpiry = new Date(Date.now() + 86400000 * 365);

  describe('RoutePlan Entity', () => {
    it('creates an active route plan with LineString geometry and supersedes previous', () => {
      const plan = RoutePlan.create({
        tenantId,
        tripId,
        distanceMeters: 12500,
        durationSeconds: 1800,
        geometry: [
          { latitude: -23.55, longitude: -46.63 },
          { latitude: -23.58, longitude: -46.66 },
        ],
      });

      expect(plan.status).toBe('ACTIVE');
      expect(plan.geometry).toHaveLength(2);

      plan.markSuperseded();
      expect(plan.status).toBe('SUPERSEDED');
    });

    it('rejects LineString with fewer than 2 points or negative distance', () => {
      expect(() =>
        RoutePlan.create({
          tenantId,
          tripId,
          geometry: [{ latitude: -23.55, longitude: -46.63 }],
        }),
      ).toThrow(PlanningDomainError);

      expect(() =>
        RoutePlan.create({
          tenantId,
          tripId,
          distanceMeters: -10,
        }),
      ).toThrow(PlanningDomainError);
    });
  });

  describe('PlanningSnapshot & OptimizationRecommendation Lifecycle', () => {
    it('generates deterministic SHA-256 hash for identical payloads', () => {
      const s1 = PlanningSnapshot.create({
        tenantId,
        inputPayload: { tripId, requiredCapacity: 10 },
      });
      const s2 = PlanningSnapshot.create({
        tenantId,
        inputPayload: { tripId, requiredCapacity: 10 },
      });
      expect(s1.inputHash).toBe(s2.inputHash);
      expect(s1.inputHash).toHaveLength(64);
    });

    it('enforces valid state machine transitions for OptimizationRecommendation', () => {
      const rec = OptimizationRecommendation.create({
        tenantId,
        planningSnapshotId: '00000000-0000-0000-0000-000000000099',
        tripId,
        algorithmName: 'DETERMINISTIC_BEST_FIT',
        algorithmVersion: '1.0.0',
        validUntil: new Date(Date.now() + 3600_000),
        impact: { spareSeats: 2 },
        proposal: { action: 'ASSIGN_RESOURCES' },
      });

      expect(rec.status).toBe('GENERATED');
      rec.startReview();
      expect(rec.status).toBe('UNDER_REVIEW');
      rec.approve();
      expect(rec.status).toBe('APPROVED');
      rec.markApplied();
      expect(rec.status).toBe('APPLIED');

      // Cannot reject or mark stale once applied
      expect(() => rec.reject(undefined, 'Tarde')).toThrow(PlanningDomainError);
      expect(() => rec.markStale('Mudou')).toThrow(PlanningDomainError);
    });

    it('requires justification when rejecting a recommendation', () => {
      const rec = OptimizationRecommendation.create({
        tenantId,
        planningSnapshotId: '00000000-0000-0000-0000-000000000099',
        algorithmName: 'DETERMINISTIC_BEST_FIT',
        algorithmVersion: '1.0.0',
        impact: {},
        proposal: {},
      });

      expect(() => rec.reject(undefined, '   ')).toThrow(PlanningDomainError);
      rec.reject(undefined, 'Preferência por veículo de reserva');
      expect(rec.status).toBe('REJECTED');
    });
  });

  describe('DeterministicOptimizerAdapter', () => {
    const adapter = new DeterministicOptimizerAdapter();

    it('ranks eligible compatible driver-vehicle pairs by best-fit capacity', () => {
      const driverD = Driver.create({
        tenantId,
        personId: '00000000-0000-0000-0000-000000000021',
        licenseNumber: 'CNH-D-1',
        licenseCategory: 'D',
        licenseExpiresAt: futureExpiry,
      });

      const driverB = Driver.create({
        tenantId,
        personId: '00000000-0000-0000-0000-000000000022',
        licenseNumber: 'CNH-B-2',
        licenseCategory: 'B',
        licenseExpiresAt: futureExpiry,
      });

      const bigBus = Vehicle.create({
        tenantId,
        fleetCode: 'BUS-44',
        plate: 'AAA1234',
        category: 'BUS',
        capacity: 44,
      });

      const van15 = Vehicle.create({
        tenantId,
        fleetCode: 'VAN-15',
        plate: 'BBB2E34',
        category: 'VAN',
        capacity: 15,
      });

      const car4 = Vehicle.create({
        tenantId,
        fleetCode: 'CAR-04',
        plate: 'CCC3F45',
        category: 'CAR',
        capacity: 4,
      });

      // Demanda para 10 passageiros: car4 insuficiente, van15 (folga 5) deve vencer bigBus (folga 34)
      const output = adapter.recommendResourcesForTrip({
        tenantId,
        tripId,
        tripVersion: 1,
        plannedStartAt: new Date(Date.now() + 86400000),
        requiredCapacity: 10,
        candidateDrivers: [driverD, driverB],
        candidateVehicles: [bigBus, van15, car4],
        busyDriverIds: new Set(),
        busyVehicleIds: new Set(),
      });

      expect(output.feasible).toBe(true);
      expect(output.status).toBe('FEASIBLE');
      expect(output.recommendations[0].proposal.vehicleId).toBe(van15.id);
      expect(output.recommendations[0].impact.spareSeats).toBe(5);
    });

    it('returns explicit INFEASIBLE diagnosis when no vehicle meets required capacity or eligibility', () => {
      const driverB = Driver.create({
        tenantId,
        personId: '00000000-0000-0000-0000-000000000022',
        licenseNumber: 'CNH-B-2',
        licenseCategory: 'B',
        licenseExpiresAt: futureExpiry,
      });

      const bus = Vehicle.create({
        tenantId,
        fleetCode: 'BUS-44',
        plate: 'AAA1234',
        category: 'BUS',
        capacity: 44,
      });

      // CNH B não pode dirigir BUS -> INFEASIBLE
      const output = adapter.recommendResourcesForTrip({
        tenantId,
        tripId,
        tripVersion: 1,
        plannedStartAt: new Date(Date.now() + 86400000),
        requiredCapacity: 20,
        candidateDrivers: [driverB],
        candidateVehicles: [bus],
        busyDriverIds: new Set(),
        busyVehicleIds: new Set(),
      });

      expect(output.feasible).toBe(false);
      expect(output.status).toBe('INFEASIBLE');
      expect(output.infeasibilityReasons).toContain(
        'NO_ELIGIBLE_COMPATIBLE_DRIVER_VEHICLE_PAIR',
      );
      expect(output.recommendations).toHaveLength(0);
    });
  });
});
