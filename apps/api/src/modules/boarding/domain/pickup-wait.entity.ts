import { randomUUID } from 'node:crypto';
import {
  NO_SHOW_TOLERANCE_SECONDS,
  type PickupWaitResult,
  BoardingDomainError,
} from './boarding.types';

export interface PickupWaitProps {
  id: string;
  tenantId: string;
  tripPassengerId: string;
  vehicleArrivedAt: Date;
  toleranceStartedAt: Date;
  toleranceEndsAt: Date;
  toleranceSeconds: number;
  closedAt?: Date;
  closedBy?: string;
  result: PickupWaitResult;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

export class PickupWait {
  private constructor(private props: PickupWaitProps) {}

  static start(props: {
    id?: string;
    tenantId: string;
    tripPassengerId: string;
    vehicleArrivedAt?: Date;
    toleranceSeconds?: number;
  }): PickupWait {
    const arrivedAt = props.vehicleArrivedAt ?? new Date();
    const toleranceSeconds = props.toleranceSeconds ?? NO_SHOW_TOLERANCE_SECONDS;
    const endsAt = new Date(arrivedAt.getTime() + toleranceSeconds * 1000);

    return new PickupWait({
      id: props.id ?? randomUUID(),
      tenantId: props.tenantId,
      tripPassengerId: props.tripPassengerId,
      vehicleArrivedAt: arrivedAt,
      toleranceStartedAt: arrivedAt,
      toleranceEndsAt: endsAt,
      toleranceSeconds,
      result: 'TOLERANCE_RUNNING',
      version: 1,
      createdAt: arrivedAt,
      updatedAt: arrivedAt,
    });
  }

  static reconstitute(props: PickupWaitProps): PickupWait {
    return new PickupWait(props);
  }

  get id(): string { return this.props.id; }
  get tenantId(): string { return this.props.tenantId; }
  get tripPassengerId(): string { return this.props.tripPassengerId; }
  get vehicleArrivedAt(): Date { return this.props.vehicleArrivedAt; }
  get toleranceStartedAt(): Date { return this.props.toleranceStartedAt; }
  get toleranceEndsAt(): Date { return this.props.toleranceEndsAt; }
  get toleranceSeconds(): number { return this.props.toleranceSeconds; }
  get closedAt(): Date | undefined { return this.props.closedAt; }
  get closedBy(): string | undefined { return this.props.closedBy; }
  get result(): PickupWaitResult { return this.props.result; }
  get version(): number { return this.props.version; }
  get createdAt(): Date { return this.props.createdAt; }
  get updatedAt(): Date { return this.props.updatedAt; }

  isEligibleForNoShow(atDate: Date = new Date()): boolean {
    return atDate.getTime() >= this.props.toleranceEndsAt.getTime();
  }

  closeAsNoShow(actorId?: string, now: Date = new Date()): void {
    if (this.props.result === 'NO_SHOW') {
      return;
    }
    if (this.props.result !== 'TOLERANCE_RUNNING' && this.props.result !== 'ELIGIBLE_FOR_NO_SHOW') {
      throw new BoardingDomainError(`Cannot mark no-show from state ${this.props.result}`);
    }
    if (!this.isEligibleForNoShow(now)) {
      const remainingSeconds = Math.ceil(
        (this.props.toleranceEndsAt.getTime() - now.getTime()) / 1000,
      );
      throw new BoardingDomainError(
        `Tolerance window active: ${remainingSeconds}s remaining before no-show is allowed`,
        'TOLERANCE_WINDOW_ACTIVE',
      );
    }

    this.props.result = 'NO_SHOW';
    this.props.closedAt = now;
    this.props.closedBy = actorId;
    this.props.updatedAt = now;
  }

  closeAsBoarded(now: Date = new Date()): void {
    if (this.props.result === 'TOLERANCE_RUNNING' || this.props.result === 'ELIGIBLE_FOR_NO_SHOW') {
      this.props.result = 'BOARDED';
      this.props.closedAt = now;
      this.props.updatedAt = now;
    }
  }
}
