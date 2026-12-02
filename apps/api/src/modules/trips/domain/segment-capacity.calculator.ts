import type { TripStop } from './trip-stop.entity';
import type { TripPassenger } from './trip-passenger.entity';
import {
  type SegmentCapacityProjection,
  TripConfirmationGuardError,
  TripDomainError,
} from './trip.types';

export interface SegmentCapacityValidationResult {
  valid: boolean;
  segments: SegmentCapacityProjection[];
  maxPlannedOccupancy: number;
  violations: Array<{
    segmentIndex: number;
    fromSequenceNo: number;
    toSequenceNo: number;
    plannedOccupancy: number;
    physicalCapacity: number;
  }>;
}

export class SegmentCapacityCalculator {
  /**
   * Calcula a ocupação planejada e confirmada em cada segmento consecutivo [stop_i -> stop_{i+1}].
   * Um passageiro ocupa `seatUnits` no segmento `i` se `pickupSeq <= stop_i.sequenceNo` e `dropoffSeq >= stop_{i+1}.sequenceNo`.
   */
  static calculate(
    stops: TripStop[],
    passengers: TripPassenger[],
    physicalCapacity: number,
  ): SegmentCapacityValidationResult {
    const orderedStops = [...stops].sort((a, b) => a.sequenceNo - b.sequenceNo);
    if (orderedStops.length < 2) {
      throw new TripDomainError('A trip requires at least 2 stops to compute segment capacity');
    }

    const seqByStopId = new Map<string, number>();
    for (const stop of orderedStops) {
      seqByStopId.set(stop.id, stop.sequenceNo);
    }

    for (const passenger of passengers) {
      const pickupSeq = seqByStopId.get(passenger.pickupStopId);
      const dropoffSeq = seqByStopId.get(passenger.dropoffStopId);
      if (pickupSeq === undefined || dropoffSeq === undefined) {
        throw new TripDomainError(
          `Passenger ${passenger.employeeId} references a stop that does not belong to the trip`,
        );
      }
      if (pickupSeq >= dropoffSeq) {
        throw new TripDomainError(
          `Passenger ${passenger.employeeId} pickup sequence (${pickupSeq}) must precede dropoff sequence (${dropoffSeq})`,
        );
      }
    }

    const segments: SegmentCapacityProjection[] = [];
    const violations: SegmentCapacityValidationResult['violations'] = [];
    let maxPlannedOccupancy = 0;

    for (let i = 0; i < orderedStops.length - 1; i++) {
      const fromStop = orderedStops[i];
      const toStop = orderedStops[i + 1];

      let plannedOccupancy = 0;
      let confirmedOccupancy = 0;

      for (const passenger of passengers) {
        if (!passenger.isActiveForPlanning()) {
          continue;
        }
        const pickupSeq = seqByStopId.get(passenger.pickupStopId)!;
        const dropoffSeq = seqByStopId.get(passenger.dropoffStopId)!;

        // O passageiro está a bordo neste segmento [fromStop -> toStop]
        if (pickupSeq <= fromStop.sequenceNo && dropoffSeq >= toStop.sequenceNo) {
          plannedOccupancy += passenger.seatUnits;
          if (passenger.isConfirmedOnboard()) {
            confirmedOccupancy += passenger.seatUnits;
          }
        }
      }

      if (plannedOccupancy > maxPlannedOccupancy) {
        maxPlannedOccupancy = plannedOccupancy;
      }

      const segment: SegmentCapacityProjection = {
        fromStopId: fromStop.id,
        toStopId: toStop.id,
        fromSequenceNo: fromStop.sequenceNo,
        toSequenceNo: toStop.sequenceNo,
        segmentIndex: i + 1,
        physicalCapacity,
        plannedOccupancy,
        confirmedOccupancy,
        remainingCapacity: physicalCapacity - plannedOccupancy,
      };
      segments.push(segment);

      if (plannedOccupancy > physicalCapacity) {
        violations.push({
          segmentIndex: i + 1,
          fromSequenceNo: fromStop.sequenceNo,
          toSequenceNo: toStop.sequenceNo,
          plannedOccupancy,
          physicalCapacity,
        });
      }
    }

    return {
      valid: violations.length === 0,
      segments,
      maxPlannedOccupancy,
      violations,
    };
  }

  static assertWithinCapacity(
    stops: TripStop[],
    passengers: TripPassenger[],
    physicalCapacity: number,
  ): SegmentCapacityValidationResult {
    const result = this.calculate(stops, passengers, physicalCapacity);
    if (!result.valid) {
      throw new TripConfirmationGuardError(
        'SEGMENT_CAPACITY_EXCEEDED',
        result.violations.map(
          (v) =>
            `Segment ${v.fromSequenceNo}->${v.toSequenceNo} planned occupancy ${v.plannedOccupancy} exceeds capacity ${v.physicalCapacity}`,
        ),
      );
    }
    return result;
  }
}
