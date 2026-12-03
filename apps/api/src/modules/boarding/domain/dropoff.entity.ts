import { randomUUID } from 'node:crypto';
import { type DropoffState, BoardingDomainError } from './boarding.types';

export interface DropoffProps {
  id: string;
  tenantId: string;
  tripPassengerId: string;
  state: DropoffState;
  driverConfirmedAt?: Date;
  driverConfirmedBy?: string;
  passengerConfirmedAt?: Date;
  passengerConfirmedBy?: string;
  adminExceptionAt?: Date;
  adminExceptionBy?: string;
  adminExceptionReason?: string;
  validatedAt?: Date;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

export class Dropoff {
  private constructor(private props: DropoffProps) {}

  static initialize(props: {
    id?: string;
    tenantId: string;
    tripPassengerId: string;
    now?: Date;
  }): Dropoff {
    const now = props.now ?? new Date();
    return new Dropoff({
      id: props.id ?? randomUUID(),
      tenantId: props.tenantId,
      tripPassengerId: props.tripPassengerId,
      state: 'WAITING_DROPOFF',
      version: 1,
      createdAt: now,
      updatedAt: now,
    });
  }

  static reconstitute(props: DropoffProps): Dropoff {
    return new Dropoff(props);
  }

  get id(): string { return this.props.id; }
  get tenantId(): string { return this.props.tenantId; }
  get tripPassengerId(): string { return this.props.tripPassengerId; }
  get state(): DropoffState { return this.props.state; }
  get driverConfirmedAt(): Date | undefined { return this.props.driverConfirmedAt; }
  get driverConfirmedBy(): string | undefined { return this.props.driverConfirmedBy; }
  get passengerConfirmedAt(): Date | undefined { return this.props.passengerConfirmedAt; }
  get passengerConfirmedBy(): string | undefined { return this.props.passengerConfirmedBy; }
  get adminExceptionAt(): Date | undefined { return this.props.adminExceptionAt; }
  get adminExceptionBy(): string | undefined { return this.props.adminExceptionBy; }
  get adminExceptionReason(): string | undefined { return this.props.adminExceptionReason; }
  get validatedAt(): Date | undefined { return this.props.validatedAt; }
  get version(): number { return this.props.version; }
  get createdAt(): Date { return this.props.createdAt; }
  get updatedAt(): Date { return this.props.updatedAt; }

  isValidated(): boolean {
    return this.props.state === 'VALIDATED_DROPOFF';
  }

  confirmByDriver(actorId?: string, now: Date = new Date()): void {
    if (
      this.props.state === 'VALIDATED_DROPOFF' ||
      this.props.state === 'DRIVER_CONFIRMED_DROPOFF'
    ) {
      return;
    }

    this.props.driverConfirmedAt = now;
    this.props.driverConfirmedBy = actorId;
    this.props.updatedAt = now;

    if (this.props.state === 'PASSENGER_CONFIRMED_DROPOFF') {
      this.props.state = 'VALIDATED_DROPOFF';
      this.props.validatedAt = now;
    } else {
      this.props.state = 'DRIVER_CONFIRMED_DROPOFF';
    }
  }

  confirmByPassenger(actorId?: string, now: Date = new Date()): void {
    if (
      this.props.state === 'VALIDATED_DROPOFF' ||
      this.props.state === 'PASSENGER_CONFIRMED_DROPOFF'
    ) {
      return;
    }

    this.props.passengerConfirmedAt = now;
    this.props.passengerConfirmedBy = actorId;
    this.props.updatedAt = now;

    if (this.props.state === 'DRIVER_CONFIRMED_DROPOFF') {
      this.props.state = 'VALIDATED_DROPOFF';
      this.props.validatedAt = now;
    } else {
      this.props.state = 'PASSENGER_CONFIRMED_DROPOFF';
    }
  }

  validateByAdminException(actorId: string | undefined, reason: string, now: Date = new Date()): void {
    if (this.props.state === 'VALIDATED_DROPOFF') {
      return;
    }
    const trimmed = reason?.trim();
    if (!trimmed) {
      throw new BoardingDomainError('Admin dropoff exception reason is required');
    }
    this.props.adminExceptionAt = now;
    this.props.adminExceptionBy = actorId;
    this.props.adminExceptionReason = trimmed;
    this.props.state = 'VALIDATED_DROPOFF';
    this.props.validatedAt = now;
    this.props.updatedAt = now;
  }
}
