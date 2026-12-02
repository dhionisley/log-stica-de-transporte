import { randomUUID } from 'node:crypto';
import {
  type StopPointCoordinates,
  type TripStatus,
  type TripStopType,
  TripDomainError,
} from './trip.types';
import { TripStop } from './trip-stop.entity';
import { TripPassenger } from './trip-passenger.entity';

export interface TripProps {
  id: string;
  tenantId: string;
  clientCompanyId?: string;
  sourceRequestId?: string;
  status: TripStatus;
  plannedStartAt: Date;
  plannedEndAt: Date;
  actualStartAt?: Date;
  actualEndAt?: Date;
  terminationReason?: string;
  cancellationReason?: string;
  currentVehicleAssignmentId?: string;
  currentDriverAssignmentId?: string;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface PlanTripStopInput {
  sequenceNo: number;
  stopType: TripStopType;
  locationSnapshot: Record<string, unknown>;
  point: StopPointCoordinates;
  plannedArrivalAt?: Date;
}

export interface PlanTripPassengerInput {
  employeeId: string;
  pickupSequenceNo: number;
  dropoffSequenceNo: number;
  seatUnits?: number;
}

export interface PlanTripProps {
  id?: string;
  tenantId: string;
  clientCompanyId?: string;
  sourceRequestId?: string;
  plannedStartAt: Date;
  plannedEndAt: Date;
  stops: PlanTripStopInput[];
  passengers: PlanTripPassengerInput[];
  now?: Date;
}

export class Trip {
  private constructor(private props: TripProps) {}

  static plan(props: PlanTripProps): {
    trip: Trip;
    stops: TripStop[];
    passengers: TripPassenger[];
  } {
    if (!props.tenantId || props.tenantId.trim().length === 0) {
      throw new TripDomainError('tenantId is required');
    }
    if (
      !(props.plannedStartAt instanceof Date) ||
      Number.isNaN(props.plannedStartAt.getTime()) ||
      !(props.plannedEndAt instanceof Date) ||
      Number.isNaN(props.plannedEndAt.getTime())
    ) {
      throw new TripDomainError('plannedStartAt and plannedEndAt must be valid dates');
    }
    if (props.plannedEndAt.getTime() <= props.plannedStartAt.getTime()) {
      throw new TripDomainError('plannedEndAt must be after plannedStartAt');
    }
    if (!Array.isArray(props.stops) || props.stops.length < 2) {
      throw new TripDomainError('A planned trip must have at least 2 stops');
    }

    const now = props.now ?? new Date();
    const tripId = props.id ?? randomUUID();

    // Valida unicidade e ordem de sequenceNo das paradas
    const stopBySeq = new Map<number, TripStop>();
    const sortedStopsInput = [...props.stops].sort((a, b) => a.sequenceNo - b.sequenceNo);
    const stops: TripStop[] = sortedStopsInput.map((s) => {
      if (stopBySeq.has(s.sequenceNo)) {
        throw new TripDomainError(`Duplicate stop sequenceNo: ${s.sequenceNo}`);
      }
      const stop = TripStop.create({
        tenantId: props.tenantId,
        tripId,
        sequenceNo: s.sequenceNo,
        stopType: s.stopType,
        locationSnapshot: s.locationSnapshot,
        point: s.point,
        plannedArrivalAt: s.plannedArrivalAt,
        now,
      });
      stopBySeq.set(s.sequenceNo, stop);
      return stop;
    });

    // Valida passageiros e coerência pickupSequenceNo < dropoffSequenceNo
    const seenEmployees = new Set<string>();
    const passengers: TripPassenger[] = (props.passengers ?? []).map((p) => {
      if (seenEmployees.has(p.employeeId)) {
        throw new TripDomainError(`Duplicate passenger employeeId in trip: ${p.employeeId}`);
      }
      seenEmployees.add(p.employeeId);

      const pickupStop = stopBySeq.get(p.pickupSequenceNo);
      const dropoffStop = stopBySeq.get(p.dropoffSequenceNo);
      if (!pickupStop) {
        throw new TripDomainError(`Pickup stop sequence ${p.pickupSequenceNo} not found`);
      }
      if (!dropoffStop) {
        throw new TripDomainError(`Dropoff stop sequence ${p.dropoffSequenceNo} not found`);
      }
      if (p.pickupSequenceNo >= p.dropoffSequenceNo) {
        throw new TripDomainError(
          `Passenger ${p.employeeId} pickup sequence (${p.pickupSequenceNo}) must be before dropoff sequence (${p.dropoffSequenceNo})`,
        );
      }

      return TripPassenger.create({
        tenantId: props.tenantId,
        tripId,
        employeeId: p.employeeId,
        pickupStopId: pickupStop.id,
        dropoffStopId: dropoffStop.id,
        seatUnits: p.seatUnits,
        now,
      });
    });

    const trip = new Trip({
      id: tripId,
      tenantId: props.tenantId,
      clientCompanyId: props.clientCompanyId,
      sourceRequestId: props.sourceRequestId,
      status: 'PLANNED',
      plannedStartAt: props.plannedStartAt,
      plannedEndAt: props.plannedEndAt,
      version: 1,
      createdAt: now,
      updatedAt: now,
    });

    return { trip, stops, passengers };
  }

  static reconstitute(props: TripProps): Trip {
    return new Trip(props);
  }

  get id(): string {
    return this.props.id;
  }

  get tenantId(): string {
    return this.props.tenantId;
  }

  get clientCompanyId(): string | undefined {
    return this.props.clientCompanyId;
  }

  get sourceRequestId(): string | undefined {
    return this.props.sourceRequestId;
  }

  get status(): TripStatus {
    return this.props.status;
  }

  get plannedStartAt(): Date {
    return this.props.plannedStartAt;
  }

  get plannedEndAt(): Date {
    return this.props.plannedEndAt;
  }

  get actualStartAt(): Date | undefined {
    return this.props.actualStartAt;
  }

  get actualEndAt(): Date | undefined {
    return this.props.actualEndAt;
  }

  get terminationReason(): string | undefined {
    return this.props.terminationReason;
  }

  get cancellationReason(): string | undefined {
    return this.props.cancellationReason;
  }

  get currentVehicleAssignmentId(): string | undefined {
    return this.props.currentVehicleAssignmentId;
  }

  get currentDriverAssignmentId(): string | undefined {
    return this.props.currentDriverAssignmentId;
  }

  get version(): number {
    return this.props.version;
  }

  get createdAt(): Date {
    return this.props.createdAt;
  }

  get updatedAt(): Date {
    return this.props.updatedAt;
  }

  setCurrentDriverAssignment(assignmentId: string, now: Date = new Date()): void {
    if (
      this.props.status === 'COMPLETED' ||
      this.props.status === 'CANCELLED' ||
      this.props.status === 'TERMINATED'
    ) {
      throw new TripDomainError(`Cannot assign driver to trip in status ${this.props.status}`);
    }
    this.props.currentDriverAssignmentId = assignmentId;
    this.props.updatedAt = now;
  }

  setCurrentVehicleAssignment(assignmentId: string, now: Date = new Date()): void {
    if (
      this.props.status === 'COMPLETED' ||
      this.props.status === 'CANCELLED' ||
      this.props.status === 'TERMINATED'
    ) {
      throw new TripDomainError(`Cannot assign vehicle to trip in status ${this.props.status}`);
    }
    this.props.currentVehicleAssignmentId = assignmentId;
    this.props.updatedAt = now;
  }

  confirm(now: Date = new Date()): void {
    if (this.props.status !== 'PLANNED') {
      throw new TripDomainError(`Cannot confirm trip in status ${this.props.status}`);
    }
    this.props.status = 'CONFIRMED';
    this.props.updatedAt = now;
  }

  dispatch(now: Date = new Date()): void {
    if (this.props.status !== 'CONFIRMED') {
      throw new TripDomainError(`Cannot dispatch trip in status ${this.props.status}`);
    }
    this.props.status = 'IN_PROGRESS';
    this.props.actualStartAt = now;
    this.props.updatedAt = now;
  }

  complete(now: Date = new Date()): void {
    if (this.props.status !== 'IN_PROGRESS') {
      throw new TripDomainError(`Cannot complete trip in status ${this.props.status}`);
    }
    this.props.status = 'COMPLETED';
    this.props.actualEndAt = now;
    this.props.updatedAt = now;
  }

  cancel(reason?: string, now: Date = new Date()): void {
    if (this.props.status !== 'DRAFT' && this.props.status !== 'PLANNED') {
      throw new TripDomainError(
        `Cannot cancel trip in status ${this.props.status}; use terminate for confirmed or in-progress trips`,
      );
    }
    this.props.status = 'CANCELLED';
    this.props.cancellationReason = reason?.trim() || undefined;
    this.props.updatedAt = now;
  }

  terminate(reason: string, now: Date = new Date()): void {
    if (this.props.status !== 'CONFIRMED' && this.props.status !== 'IN_PROGRESS') {
      throw new TripDomainError(`Cannot terminate trip in status ${this.props.status}`);
    }
    const trimmed = reason?.trim();
    if (!trimmed || trimmed.length === 0) {
      throw new TripDomainError('Termination reason is required');
    }
    this.props.status = 'TERMINATED';
    this.props.terminationReason = trimmed;
    this.props.actualEndAt = now;
    this.props.updatedAt = now;
  }
}
