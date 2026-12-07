import { OrHeuristicOptimizationSolver } from '../src/modules/planning/domain/or-heuristic-optimization.solver';
import { OptimizationPolicy } from '../src/modules/planning/domain/optimization-policy.entity';
import { Driver } from '../src/modules/workforce/domain/driver.entity';
import { Vehicle } from '../src/modules/fleet/domain/vehicle.entity';
import { TripStop } from '../src/modules/trips/domain/trip-stop.entity';
import { TripPassenger } from '../src/modules/trips/domain/trip-passenger.entity';

describe('Optimization Engine Solver Domain (M10.2)', () => {
  const solver = new OrHeuristicOptimizationSolver();
  const tenantId = '11111111-1111-4111-8111-111111111111';
  const tripId = '22222222-2222-4222-8222-222222222222';
  const plannedStartAt = new Date('2026-12-10T08:00:00.000Z');
  const plannedEndAt = new Date('2026-12-10T09:30:00.000Z');
  const futureExpiry = new Date('2028-01-01T00:00:00.000Z');

  function makePolicy() {
    return OptimizationPolicy.create({
      tenantId,
      policyVersion: 1,
      isActive: true,
    });
  }

  function makeDriver(id: string, category: 'B' | 'D' = 'D', status: 'ACTIVE' | 'SUSPENDED' = 'ACTIVE') {
    const now = new Date('2026-12-01T00:00:00.000Z');
    return Driver.reconstitute({
      id,
      tenantId,
      personId: id,
      licenseNumber: `CNH-${id.slice(0, 6)}`,
      licenseCategory: category,
      licenseExpiresAt: futureExpiry,
      status,
      version: 1,
      createdAt: now,
      updatedAt: now,
    });
  }

  function makeVehicle(
    id: string,
    fleetCode: string,
    capacity: number,
    category: 'VAN' | 'BUS' = 'VAN',
    operationalStatus: 'AVAILABLE' | 'OUT_OF_SERVICE' = 'AVAILABLE',
  ) {
    const now = new Date('2026-12-01T00:00:00.000Z');
    return Vehicle.reconstitute({
      id,
      tenantId,
      fleetCode,
      plate: `ABC1D${capacity.toString().padStart(2, '0')}`,
      plateNormalized: `ABC1D${capacity.toString().padStart(2, '0')}`,
      category,
      capacity,
      accessibilityFeatures: [],
      odometerKm: 10000,
      status: 'ACTIVE',
      operationalStatus,
      version: 1,
      createdAt: now,
      updatedAt: now,
    });
  }

  function makeStops(ids: string[]) {
    return ids.map((id, idx) =>
      TripStop.create({
        id,
        tenantId,
        tripId,
        sequenceNo: idx + 1,
        stopType: idx === 0 ? 'PICKUP' : idx === ids.length - 1 ? 'DROPOFF' : 'MIXED',
        locationSnapshot: { name: `Stop ${idx + 1}` },
        point: { latitude: -23.55 - idx * 0.01, longitude: -46.63 - idx * 0.01 },
      }),
    );
  }

  it('evaluates seat capacity per segment (reusing seats freed at intermediate stops)', () => {
    // 3 stops: A -> B -> C. 3 passengers total (2 on A->B, 1 on B->C). Peak segment occupancy = 2.
    const stops = makeStops(['stop-a', 'stop-b', 'stop-c']);
    const passengers = [
      TripPassenger.create({ tenantId, tripId, employeeId: 'e1', pickupStopId: 'stop-a', dropoffStopId: 'stop-b' }),
      TripPassenger.create({ tenantId, tripId, employeeId: 'e2', pickupStopId: 'stop-a', dropoffStopId: 'stop-b' }),
      TripPassenger.create({ tenantId, tripId, employeeId: 'e3', pickupStopId: 'stop-b', dropoffStopId: 'stop-c' }),
    ];

    const van2 = makeVehicle('veh-2', 'VAN-02', 2, 'VAN');
    const drv = makeDriver('drv-1', 'D');

    const res = solver.solve({
      tenantId,
      mode: 'BATCH',
      policy: makePolicy(),
      trip: {
        tripId,
        tripVersion: 1,
        tripStatus: 'PLANNED',
        plannedStartAt,
        plannedEndAt,
        stops,
        passengers,
      },
      candidateDrivers: [drv],
      candidateVehicles: [van2],
      busyDriverIds: new Set(),
      busyVehicleIds: new Set(),
    });

    expect(res.feasible).toBe(true);
    expect(res.status).toBe('FEASIBLE');
    expect(res.recommendations).toHaveLength(1);
    expect(res.recommendations[0].impact.after.peakSegmentOccupancy).toBe(2);
    expect(res.recommendations[0].explanation).toContain('reutilizando assentos liberados');
  });

  it('returns INFEASIBLE when blocked vehicles or ineligible drivers leave no valid pair', () => {
    const stops = makeStops(['s1', 's2']);
    const passengers = [
      TripPassenger.create({ tenantId, tripId, employeeId: 'e1', pickupStopId: 's1', dropoffStopId: 's2', seatUnits: 15 }),
    ];
    const blockedBus = makeVehicle('veh-blk', 'BUS-BLK', 40, 'BUS', 'OUT_OF_SERVICE');
    const smallVan = makeVehicle('veh-sm', 'VAN-SM', 8, 'VAN', 'AVAILABLE');
    const catBDriver = makeDriver('drv-b', 'B');

    const res = solver.solve({
      tenantId,
      mode: 'BATCH',
      policy: makePolicy(),
      trip: {
        tripId,
        tripVersion: 1,
        tripStatus: 'PLANNED',
        plannedStartAt,
        plannedEndAt,
        stops,
        passengers,
      },
      candidateDrivers: [catBDriver],
      candidateVehicles: [blockedBus, smallVan],
      busyDriverIds: new Set(),
      busyVehicleIds: new Set(),
    });

    expect(res.feasible).toBe(false);
    expect(res.status).toBe('INFEASIBLE');
    expect(res.recommendations).toHaveLength(0);
    expect(res.infeasibilityReasons.some((r) => r.includes('INSUFFICIENT_SEGMENT_CAPACITY'))).toBe(true);
  });

  it('returns INFEASIBLE_WITHOUT_OVERRIDE when an eligible pair exists but has schedule conflict', () => {
    const stops = makeStops(['s1', 's2']);
    const passengers = [
      TripPassenger.create({ tenantId, tripId, employeeId: 'e1', pickupStopId: 's1', dropoffStopId: 's2', seatUnits: 6 }),
    ];
    const van = makeVehicle('veh-1', 'VAN-01', 10, 'VAN');
    const drv = makeDriver('drv-1', 'D');

    const res = solver.solve({
      tenantId,
      mode: 'BATCH',
      policy: makePolicy(),
      trip: {
        tripId,
        tripVersion: 1,
        tripStatus: 'PLANNED',
        plannedStartAt,
        plannedEndAt,
        stops,
        passengers,
      },
      candidateDrivers: [drv],
      candidateVehicles: [van],
      busyDriverIds: new Set(['drv-1']),
      busyVehicleIds: new Set(),
    });

    expect(res.feasible).toBe(false);
    expect(res.status).toBe('INFEASIBLE_WITHOUT_OVERRIDE');
    expect(res.overrideRequiredReasons[0]).toContain('SCHEDULE_OVERLAP_OVERRIDE_REQUIRED');
  });

  it('enforces plan stability penalty during REPLANNING on CONFIRMED trips to prevent unnecessary swaps', () => {
    const stops = makeStops(['s1', 's2']);
    const passengers = [
      TripPassenger.create({ tenantId, tripId, employeeId: 'e1', pickupStopId: 's1', dropoffStopId: 's2', seatUnits: 10 }),
    ];

    // Veículo atual tem 15 assentos (5 livres); alternativo tem 10 assentos (0 livres, melhor best-fit puro).
    // Em REPLANNING de viagem CONFIRMED, a penalidade de estabilidade deve manter o veículo atual no topo!
    const currentVan = makeVehicle('veh-cur', 'VAN-CUR', 15, 'VAN');
    const tighterVan = makeVehicle('veh-alt', 'VAN-ALT', 10, 'VAN');
    const drv = makeDriver('drv-1', 'D');

    const res = solver.solve({
      tenantId,
      mode: 'REPLANNING',
      policy: makePolicy(),
      trip: {
        tripId,
        tripVersion: 2,
        tripStatus: 'CONFIRMED',
        plannedStartAt,
        plannedEndAt,
        stops,
        passengers,
        currentDriverId: 'drv-1',
        currentVehicleId: 'veh-cur',
        currentVehicleCapacity: 15,
      },
      candidateDrivers: [drv],
      candidateVehicles: [currentVan, tighterVan],
      busyDriverIds: new Set(),
      busyVehicleIds: new Set(),
    });

    expect(res.feasible).toBe(true);
    expect(res.recommendations).toHaveLength(2);
    const best = res.recommendations[0];
    expect(best.proposal.action).toBe('ASSIGN_RESOURCES');
    if (best.proposal.action === 'ASSIGN_RESOURCES') {
      expect(best.proposal.vehicleId).toBe('veh-cur');
      expect(best.proposal.keptCurrentAssignment).toBe(true);
    }
    expect(best.impact.after.disruptionCost).toBe(0);
    expect(res.recommendations[1].impact.after.disruptionCost).toBeGreaterThan(0);
  });

  it('produces a MULTI_VEHICLE_RESCUE recommendation in CONTINGENCY mode when no single vehicle fits', () => {
    const stops = makeStops(['s1', 's2']);
    const passengers = [
      TripPassenger.create({ tenantId, tripId, employeeId: 'e1', pickupStopId: 's1', dropoffStopId: 's2', seatUnits: 18 }),
    ];

    const brokenBus = makeVehicle('veh-broken', 'BUS-01', 30, 'BUS');
    const vanA = makeVehicle('veh-a', 'VAN-A', 12, 'VAN');
    const vanB = makeVehicle('veh-b', 'VAN-B', 10, 'VAN');
    const drv1 = makeDriver('drv-1', 'D');
    const drv2 = makeDriver('drv-2', 'D');

    const res = solver.solve({
      tenantId,
      mode: 'CONTINGENCY',
      policy: makePolicy(),
      trip: {
        tripId,
        tripVersion: 3,
        tripStatus: 'IN_PROGRESS',
        plannedStartAt,
        plannedEndAt,
        stops,
        passengers,
        brokenVehicleId: 'veh-broken',
      },
      candidateDrivers: [drv1, drv2],
      candidateVehicles: [brokenBus, vanA, vanB],
      busyDriverIds: new Set(),
      busyVehicleIds: new Set(),
    });

    expect(res.feasible).toBe(true);
    expect(res.recommendations).toHaveLength(1);
    const proposal = res.recommendations[0].proposal;
    expect(proposal.action).toBe('MULTI_VEHICLE_RESCUE');
    if (proposal.action === 'MULTI_VEHICLE_RESCUE') {
      expect(proposal.allocations).toHaveLength(2);
      const totalAllocated = proposal.allocations.reduce((s, a) => s + a.allocatedSeats, 0);
      expect(totalAllocated).toBe(18);
    }
  });
});
