import { randomUUID } from 'node:crypto';
import {
  PASSENGER_CANCELLATION_CUTOFF_SECONDS,
  type PassengerCancellationType,
  BoardingDomainError,
} from './boarding.types';

export interface PassengerCancellationProps {
  id: string;
  tenantId: string;
  tripPassengerId: string;
  requestedBy?: string;
  requestedAt: Date;
  reason: string;
  cancellationType: PassengerCancellationType;
  cutoffSnapshotSeconds: number;
  approvedBy?: string;
  status: 'APPROVED' | 'REJECTED';
}

export class PassengerCancellation {
  private constructor(private readonly props: PassengerCancellationProps) {}

  static requestRegular(props: {
    id?: string;
    tenantId: string;
    tripPassengerId: string;
    scheduledPickupAt: Date;
    reason: string;
    requestedBy?: string;
    now?: Date;
    cutoffSeconds?: number;
  }): PassengerCancellation {
    const now = props.now ?? new Date();
    const cutoffSeconds = props.cutoffSeconds ?? PASSENGER_CANCELLATION_CUTOFF_SECONDS;
    const reason = props.reason?.trim();
    if (!reason) {
      throw new BoardingDomainError('Cancellation reason is required');
    }

    const secondsBeforePickup = Math.floor(
      (props.scheduledPickupAt.getTime() - now.getTime()) / 1000,
    );
    if (secondsBeforePickup < cutoffSeconds) {
      throw new BoardingDomainError(
        `Regular passenger cancellation requires at least ${cutoffSeconds}s notice (${secondsBeforePickup}s remaining)`,
        'CANCELLATION_CUTOFF_EXCEEDED',
      );
    }

    return new PassengerCancellation({
      id: props.id ?? randomUUID(),
      tenantId: props.tenantId,
      tripPassengerId: props.tripPassengerId,
      requestedBy: props.requestedBy,
      requestedAt: now,
      reason,
      cancellationType: 'PASSENGER_REGULAR',
      cutoffSnapshotSeconds: cutoffSeconds,
      status: 'APPROVED',
    });
  }

  static applyAdminException(props: {
    id?: string;
    tenantId: string;
    tripPassengerId: string;
    reason: string;
    approvedBy?: string;
    now?: Date;
    cutoffSeconds?: number;
  }): PassengerCancellation {
    const now = props.now ?? new Date();
    const reason = props.reason?.trim();
    if (!reason) {
      throw new BoardingDomainError('Admin cancellation reason is required');
    }

    return new PassengerCancellation({
      id: props.id ?? randomUUID(),
      tenantId: props.tenantId,
      tripPassengerId: props.tripPassengerId,
      requestedBy: props.approvedBy,
      requestedAt: now,
      reason,
      cancellationType: 'ADMIN_EXCEPTION',
      cutoffSnapshotSeconds: props.cutoffSeconds ?? PASSENGER_CANCELLATION_CUTOFF_SECONDS,
      approvedBy: props.approvedBy,
      status: 'APPROVED',
    });
  }

  static reconstitute(props: PassengerCancellationProps): PassengerCancellation {
    return new PassengerCancellation(props);
  }

  get id(): string { return this.props.id; }
  get tenantId(): string { return this.props.tenantId; }
  get tripPassengerId(): string { return this.props.tripPassengerId; }
  get requestedBy(): string | undefined { return this.props.requestedBy; }
  get requestedAt(): Date { return this.props.requestedAt; }
  get reason(): string { return this.props.reason; }
  get cancellationType(): PassengerCancellationType { return this.props.cancellationType; }
  get cutoffSnapshotSeconds(): number { return this.props.cutoffSnapshotSeconds; }
  get approvedBy(): string | undefined { return this.props.approvedBy; }
  get status(): 'APPROVED' | 'REJECTED' { return this.props.status; }
}
