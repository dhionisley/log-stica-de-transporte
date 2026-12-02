import { randomUUID } from 'node:crypto';
import { type TripPassengerStatus, TripDomainError } from './trip.types';

export interface TripPassengerProps {
  id: string;
  tenantId: string;
  tripId: string;
  employeeId: string;
  pickupStopId: string;
  dropoffStopId: string;
  status: TripPassengerStatus;
  seatUnits: number;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreateTripPassengerProps {
  id?: string;
  tenantId: string;
  tripId: string;
  employeeId: string;
  pickupStopId: string;
  dropoffStopId: string;
  seatUnits?: number;
  now?: Date;
}

export class TripPassenger {
  private constructor(private props: TripPassengerProps) {}

  static create(props: CreateTripPassengerProps): TripPassenger {
    if (!props.employeeId || props.employeeId.trim().length === 0) {
      throw new TripDomainError('Passenger employeeId is required');
    }
    if (!props.pickupStopId || !props.dropoffStopId) {
      throw new TripDomainError('pickupStopId and dropoffStopId are required');
    }
    if (props.pickupStopId === props.dropoffStopId) {
      throw new TripDomainError('pickupStopId and dropoffStopId must be different');
    }
    const seatUnits = props.seatUnits ?? 1;
    if (!Number.isInteger(seatUnits) || seatUnits < 1) {
      throw new TripDomainError('seatUnits must be an integer >= 1');
    }

    const now = props.now ?? new Date();
    return new TripPassenger({
      id: props.id ?? randomUUID(),
      tenantId: props.tenantId,
      tripId: props.tripId,
      employeeId: props.employeeId,
      pickupStopId: props.pickupStopId,
      dropoffStopId: props.dropoffStopId,
      status: 'EXPECTED',
      seatUnits,
      version: 1,
      createdAt: now,
      updatedAt: now,
    });
  }

  static reconstitute(props: TripPassengerProps): TripPassenger {
    return new TripPassenger(props);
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

  get employeeId(): string {
    return this.props.employeeId;
  }

  get pickupStopId(): string {
    return this.props.pickupStopId;
  }

  get dropoffStopId(): string {
    return this.props.dropoffStopId;
  }

  get status(): TripPassengerStatus {
    return this.props.status;
  }

  get seatUnits(): number {
    return this.props.seatUnits;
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

  isActiveForPlanning(): boolean {
    return this.props.status !== 'CANCELLED' && this.props.status !== 'NO_SHOW';
  }

  isConfirmedOnboard(): boolean {
    return this.props.status === 'ONBOARD' || this.props.status === 'WAITING_DROPOFF';
  }
}
