import { Trip } from '../src/modules/trips/domain/trip.entity';
import { SegmentCapacityCalculator } from '../src/modules/trips/domain/segment-capacity.calculator';
import {
  DriverAssignment,
  VehicleAssignment,
} from '../src/modules/trips/domain/trip-assignments.entity';
import {
  TripConfirmationGuardError,
  TripDomainError,
} from '../src/modules/trips/domain/trip.types';

describe('Trip Core Domain, Segment Capacity & Assignments', () => {
  const tenantId = '00000000-0000-0000-0000-000000000001';
  const emp1 = '00000000-0000-0000-0000-000000000011';
  const emp2 = '00000000-0000-0000-0000-000000000012';
  const emp3 = '00000000-0000-0000-0000-000000000013';

  const start = new Date('2026-12-15T07:00:00.000Z');
  const end = new Date('2026-12-15T09:00:00.000Z');

  const threeStops = [
    {
      sequenceNo: 1,
      stopType: 'PICKUP' as const,
      locationSnapshot: { name: 'Parada 1' },
      point: { latitude: -23.55, longitude: -46.63 },
    },
    {
      sequenceNo: 2,
      stopType: 'MIXED' as const,
      locationSnapshot: { name: 'Parada 2' },
      point: { latitude: -23.56, longitude: -46.64 },
    },
    {
      sequenceNo: 3,
      stopType: 'DROPOFF' as const,
      locationSnapshot: { name: 'Parada 3' },
      point: { latitude: -23.58, longitude: -46.66 },
    },
  ];

  describe('Trip Planning & State Machine', () => {
    it('plans a valid trip with ordered stops and coherent passengers', () => {
      const { trip, stops, passengers } = Trip.plan({
        tenantId,
        plannedStartAt: start,
        plannedEndAt: end,
        stops: threeStops,
        passengers: [
          { employeeId: emp1, pickupSequenceNo: 1, dropoffSequenceNo: 2 },
          { employeeId: emp2, pickupSequenceNo: 1, dropoffSequenceNo: 3 },
        ],
      });

      expect(trip.status).toBe('PLANNED');
      expect(stops).toHaveLength(3);
      expect(passengers).toHaveLength(2);
    });

    it('rejects passenger with pickup sequence >= dropoff sequence', () => {
      expect(() =>
        Trip.plan({
          tenantId,
          plannedStartAt: start,
          plannedEndAt: end,
          stops: threeStops,
          passengers: [
            { employeeId: emp1, pickupSequenceNo: 2, dropoffSequenceNo: 1 },
          ],
        }),
      ).toThrow(TripDomainError);

      expect(() =>
        Trip.plan({
          tenantId,
          plannedStartAt: start,
          plannedEndAt: end,
          stops: threeStops,
          passengers: [
            { employeeId: emp1, pickupSequenceNo: 2, dropoffSequenceNo: 2 },
          ],
        }),
      ).toThrow(TripDomainError);
    });

    it('enforces valid trip lifecycle transitions and stop transitions', () => {
      const { trip, stops } = Trip.plan({
        tenantId,
        plannedStartAt: start,
        plannedEndAt: end,
        stops: threeStops,
        passengers: [],
      });

      expect(() => trip.dispatch()).toThrow(TripDomainError); // Cannot dispatch before confirm
      trip.confirm();
      expect(trip.status).toBe('CONFIRMED');

      expect(() => trip.cancel('Não pode cancelar confirmada')).toThrow(TripDomainError);

      trip.dispatch();
      expect(trip.status).toBe('IN_PROGRESS');
      expect(trip.actualStartAt).toBeDefined();

      // Stop lifecycle
      stops[0].arrive();
      expect(stops[0].status).toBe('ARRIVED');
      stops[0].complete();
      expect(stops[0].status).toBe('COMPLETED');

      trip.complete();
      expect(trip.status).toBe('COMPLETED');
      expect(trip.actualEndAt).toBeDefined();
    });

    it('requires reason when terminating a confirmed or in-progress trip', () => {
      const { trip } = Trip.plan({
        tenantId,
        plannedStartAt: start,
        plannedEndAt: end,
        stops: threeStops,
        passengers: [],
      });
      trip.confirm();

      expect(() => trip.terminate('   ')).toThrow(TripDomainError);
      trip.terminate('Pane mecânica no trajeto');
      expect(trip.status).toBe('TERMINATED');
      expect(trip.terminationReason).toBe('Pane mecânica no trajeto');
    });
  });

  describe('SegmentCapacityCalculator', () => {
    it('allows seat reuse across intermediate stops when capacity is respected per segment', () => {
      // Veículo de 2 lugares:
      // Trecho 1->2: emp1 (1->2) + emp2 (1->3) = 2 ocupados (OK)
      // Na parada 2, emp1 desembarca e emp3 embarca
      // Trecho 2->3: emp2 (1->3) + emp3 (2->3) = 2 ocupados (OK)
      const { stops, passengers } = Trip.plan({
        tenantId,
        plannedStartAt: start,
        plannedEndAt: end,
        stops: threeStops,
        passengers: [
          { employeeId: emp1, pickupSequenceNo: 1, dropoffSequenceNo: 2, seatUnits: 1 },
          { employeeId: emp2, pickupSequenceNo: 1, dropoffSequenceNo: 3, seatUnits: 1 },
          { employeeId: emp3, pickupSequenceNo: 2, dropoffSequenceNo: 3, seatUnits: 1 },
        ],
      });

      const result = SegmentCapacityCalculator.assertWithinCapacity(stops, passengers, 2);
      expect(result.valid).toBe(true);
      expect(result.maxPlannedOccupancy).toBe(2);
      expect(result.segments).toHaveLength(2);
      expect(result.segments[0].plannedOccupancy).toBe(2);
      expect(result.segments[1].plannedOccupancy).toBe(2);
      expect(result.segments[0].remainingCapacity).toBe(0);
    });

    it('blocks confirmation when any segment exceeds physical capacity including multi seat_units', () => {
      // Veículo de 2 lugares, mas emp2 ocupa 2 seatUnits (ex: cadeira de rodas) + emp1 ocupa 1 = 3 no segmento 1->2
      const { stops, passengers } = Trip.plan({
        tenantId,
        plannedStartAt: start,
        plannedEndAt: end,
        stops: threeStops,
        passengers: [
          { employeeId: emp1, pickupSequenceNo: 1, dropoffSequenceNo: 2, seatUnits: 1 },
          { employeeId: emp2, pickupSequenceNo: 1, dropoffSequenceNo: 3, seatUnits: 2 },
        ],
      });

      expect(() =>
        SegmentCapacityCalculator.assertWithinCapacity(stops, passengers, 2),
      ).toThrow(TripConfirmationGuardError);

      const calc = SegmentCapacityCalculator.calculate(stops, passengers, 2);
      expect(calc.valid).toBe(false);
      expect(calc.violations).toHaveLength(1);
      expect(calc.violations[0].fromSequenceNo).toBe(1);
      expect(calc.violations[0].toSequenceNo).toBe(2);
      expect(calc.violations[0].plannedOccupancy).toBe(3);
    });
  });

  describe('Temporal Resource Assignments', () => {
    it('closes previous assignment as REPLACED with effectiveTo timestamp', () => {
      const driverAssign = DriverAssignment.create({
        tenantId,
        tripId: '00000000-0000-0000-0000-000000000099',
        driverId: '00000000-0000-0000-0000-000000000088',
        eligibilitySnapshot: { isEligible: true },
      });
      driverAssign.markReplaced();
      expect(driverAssign.status).toBe('REPLACED');
      expect(driverAssign.effectiveTo).toBeDefined();

      const vehicleAssign = VehicleAssignment.create({
        tenantId,
        tripId: '00000000-0000-0000-0000-000000000099',
        vehicleId: '00000000-0000-0000-0000-000000000077',
        capacitySnapshot: 15,
      });
      vehicleAssign.markReplaced();
      expect(vehicleAssign.status).toBe('REPLACED');
      expect(vehicleAssign.effectiveTo).toBeDefined();
    });
  });
});
