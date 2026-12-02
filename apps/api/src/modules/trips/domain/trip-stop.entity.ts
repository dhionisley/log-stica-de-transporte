import { randomUUID } from 'node:crypto';
import {
  type StopPointCoordinates,
  type TripStopStatus,
  type TripStopType,
  TripDomainError,
} from './trip.types';

export interface TripStopProps {
  id: string;
  tenantId: string;
  tripId: string;
  sequenceNo: number;
  stopType: TripStopType;
  locationSnapshot: Record<string, unknown>;
  point: StopPointCoordinates;
  plannedArrivalAt?: Date;
  actualArrivalAt?: Date;
  status: TripStopStatus;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreateTripStopProps {
  id?: string;
  tenantId: string;
  tripId: string;
  sequenceNo: number;
  stopType: TripStopType;
  locationSnapshot: Record<string, unknown>;
  point: StopPointCoordinates;
  plannedArrivalAt?: Date;
  now?: Date;
}

export class TripStop {
  private constructor(private props: TripStopProps) {}

  static create(props: CreateTripStopProps): TripStop {
    if (!Number.isInteger(props.sequenceNo) || props.sequenceNo < 1) {
      throw new TripDomainError('Stop sequenceNo must be an integer >= 1');
    }
    if (
      !props.point ||
      typeof props.point.latitude !== 'number' ||
      typeof props.point.longitude !== 'number' ||
      props.point.latitude < -90 ||
      props.point.latitude > 90 ||
      props.point.longitude < -180 ||
      props.point.longitude > 180
    ) {
      throw new TripDomainError('Invalid geographic coordinates for TripStop');
    }

    const now = props.now ?? new Date();
    return new TripStop({
      id: props.id ?? randomUUID(),
      tenantId: props.tenantId,
      tripId: props.tripId,
      sequenceNo: props.sequenceNo,
      stopType: props.stopType,
      locationSnapshot: { ...props.locationSnapshot },
      point: { ...props.point },
      plannedArrivalAt: props.plannedArrivalAt,
      status: 'PENDING',
      version: 1,
      createdAt: now,
      updatedAt: now,
    });
  }

  static reconstitute(props: TripStopProps): TripStop {
    return new TripStop(props);
  }

  get id(): string {
    return this.props.id;
  }

  get tenantId(): string {
    return this.props.tenantId;
  }

  get tripId(): string {
    return this.props.tripId;
  }

  get sequenceNo(): number {
    return this.props.sequenceNo;
  }

  get stopType(): TripStopType {
    return this.props.stopType;
  }

  get locationSnapshot(): Record<string, unknown> {
    return { ...this.props.locationSnapshot };
  }

  get point(): StopPointCoordinates {
    return { ...this.props.point };
  }

  get plannedArrivalAt(): Date | undefined {
    return this.props.plannedArrivalAt;
  }

  get actualArrivalAt(): Date | undefined {
    return this.props.actualArrivalAt;
  }

  get status(): TripStopStatus {
    return this.props.status;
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

  markApproaching(now: Date = new Date()): void {
    if (this.props.status !== 'PENDING') {
      throw new TripDomainError(`Cannot mark stop approaching from status ${this.props.status}`);
    }
    this.props.status = 'APPROACHING';
    this.props.updatedAt = now;
  }

  arrive(now: Date = new Date()): void {
    if (this.props.status !== 'PENDING' && this.props.status !== 'APPROACHING') {
      throw new TripDomainError(`Cannot arrive at stop in status ${this.props.status}`);
    }
    this.props.status = 'ARRIVED';
    this.props.actualArrivalAt = now;
    this.props.updatedAt = now;
  }

  complete(now: Date = new Date()): void {
    if (this.props.status !== 'ARRIVED') {
      throw new TripDomainError(`Cannot complete stop in status ${this.props.status}`);
    }
    this.props.status = 'COMPLETED';
    this.props.updatedAt = now;
  }

  skip(now: Date = new Date()): void {
    if (this.props.status === 'COMPLETED' || this.props.status === 'SKIPPED') {
      throw new TripDomainError(`Cannot skip stop in status ${this.props.status}`);
    }
    this.props.status = 'SKIPPED';
    this.props.updatedAt = now;
  }
}
