export type TripStatus =
  | 'DRAFT'
  | 'PLANNED'
  | 'CONFIRMED'
  | 'IN_PROGRESS'
  | 'COMPLETED'
  | 'CANCELLED'
  | 'TERMINATED';

export type TripStopType = 'PICKUP' | 'DROPOFF' | 'MIXED' | 'WAYPOINT';

export type TripStopStatus =
  | 'PENDING'
  | 'APPROACHING'
  | 'ARRIVED'
  | 'COMPLETED'
  | 'SKIPPED';

export type TripPassengerStatus =
  | 'EXPECTED'
  | 'WAITING_PICKUP'
  | 'ONBOARD'
  | 'WAITING_DROPOFF'
  | 'DROPPED_OFF'
  | 'CANCELLED'
  | 'NO_SHOW';

export type AssignmentStatus = 'ACTIVE' | 'REPLACED' | 'CANCELLED';

export interface StopPointCoordinates {
  latitude: number;
  longitude: number;
}

export interface SegmentCapacityProjection {
  fromStopId: string;
  toStopId: string;
  fromSequenceNo: number;
  toSequenceNo: number;
  segmentIndex: number;
  physicalCapacity: number;
  plannedOccupancy: number;
  confirmedOccupancy: number;
  remainingCapacity: number;
}

export class TripDomainError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TripDomainError';
  }
}

export class TripConfirmationGuardError extends Error {
  constructor(
    public readonly code: string,
    public readonly reasons: string[],
  ) {
    super(`Trip confirmation blocked (${code}): ${reasons.join('; ')}`);
    this.name = 'TripConfirmationGuardError';
  }
}
