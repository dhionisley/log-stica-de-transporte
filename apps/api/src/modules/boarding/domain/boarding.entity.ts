import { randomUUID } from 'node:crypto';
import { type BoardingState, BoardingDomainError } from './boarding.types';

export interface BoardingProps {
  id: string;
  tenantId: string;
  tripPassengerId: string;
  state: BoardingState;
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

export class Boarding {
  private constructor(private props: BoardingProps) {}

  static initialize(props: {
    id?: string;
    tenantId: string;
    tripPassengerId: string;
    now?: Date;
  }): Boarding {
    const now = props.now ?? new Date();
    return new Boarding({
      id: props.id ?? randomUUID(),
      tenantId: props.tenantId,
      tripPassengerId: props.tripPassengerId,
      state: 'WAITING_PICKUP',
      version: 1,
      createdAt: now,
      updatedAt: now,
    });
  }

  static reconstitute(props: BoardingProps): Boarding {
    return new Boarding(props);
  }

  get id(): string { return this.props.id; }
  get tenantId(): string { return this.props.tenantId; }
  get tripPassengerId(): string { return this.props.tripPassengerId; }
  get state(): BoardingState { return this.props.state; }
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

  isOperationallyBoarded(): boolean {
    return (
      this.props.state === 'VALIDATED' ||
      this.props.state === 'OPERATIONALLY_ACCEPTED_PASSENGER_PENDING' ||
      this.props.state === 'CONTESTED'
    );
  }

  /**
   * Confirmação do motorista (suporta ordem motorista->passageiro e passageiro->motorista).
   */
  confirmByDriver(actorId?: string, now: Date = new Date()): void {
    if (this.props.state === 'VALIDATED' || this.props.state === 'DRIVER_CONFIRMED') {
      return; // Idempotente para retry offline
    }
    if (
      this.props.state !== 'EXPECTED' &&
      this.props.state !== 'WAITING_PICKUP' &&
      this.props.state !== 'PASSENGER_CONFIRMED'
    ) {
      throw new BoardingDomainError(
        `Driver cannot confirm boarding in state ${this.props.state}`,
      );
    }

    this.props.driverConfirmedAt = now;
    this.props.driverConfirmedBy = actorId;
    this.props.updatedAt = now;

    if (this.props.state === 'PASSENGER_CONFIRMED') {
      this.props.state = 'VALIDATED';
      this.props.validatedAt = now;
    } else {
      this.props.state = 'DRIVER_CONFIRMED';
    }
  }

  /**
   * Confirmação do passageiro (suporta ordem inversa ou pós-exceção admin).
   */
  confirmByPassenger(actorId?: string, now: Date = new Date()): void {
    if (this.props.state === 'VALIDATED' || this.props.state === 'PASSENGER_CONFIRMED') {
      return; // Idempotente
    }
    if (
      this.props.state !== 'EXPECTED' &&
      this.props.state !== 'WAITING_PICKUP' &&
      this.props.state !== 'DRIVER_CONFIRMED' &&
      this.props.state !== 'OPERATIONALLY_ACCEPTED_PASSENGER_PENDING'
    ) {
      throw new BoardingDomainError(
        `Passenger cannot confirm boarding in state ${this.props.state}`,
      );
    }

    this.props.passengerConfirmedAt = now;
    this.props.passengerConfirmedBy = actorId;
    this.props.updatedAt = now;

    if (
      this.props.state === 'DRIVER_CONFIRMED' ||
      this.props.state === 'OPERATIONALLY_ACCEPTED_PASSENGER_PENDING'
    ) {
      this.props.state = 'VALIDATED';
      this.props.validatedAt = now;
    } else {
      this.props.state = 'PASSENGER_CONFIRMED';
    }
  }

  /**
   * Exceção administrativa quando motorista confirmou e passageiro não pôde confirmar.
   */
  applyAdminException(actorId: string | undefined, reason: string, now: Date = new Date()): void {
    if (this.props.state !== 'DRIVER_CONFIRMED') {
      throw new BoardingDomainError(
        `Admin exception requires DRIVER_CONFIRMED state, got ${this.props.state}`,
      );
    }
    const trimmed = reason?.trim();
    if (!trimmed) {
      throw new BoardingDomainError('Admin exception reason is required');
    }

    this.props.adminExceptionAt = now;
    this.props.adminExceptionBy = actorId;
    this.props.adminExceptionReason = trimmed;
    this.props.state = 'OPERATIONALLY_ACCEPTED_PASSENGER_PENDING';
    this.props.updatedAt = now;
  }

  /**
   * Contestação pelo passageiro após exceção administrativa (preserva continuidade operacional).
   */
  contestByPassenger(reason: string, now: Date = new Date()): void {
    if (this.props.state !== 'OPERATIONALLY_ACCEPTED_PASSENGER_PENDING') {
      throw new BoardingDomainError(
        `Boarding can only be contested from OPERATIONALLY_ACCEPTED_PASSENGER_PENDING, got ${this.props.state}`,
      );
    }
    if (!reason?.trim()) {
      throw new BoardingDomainError('Contest reason is required');
    }
    this.props.state = 'CONTESTED';
    this.props.updatedAt = now;
  }
}
