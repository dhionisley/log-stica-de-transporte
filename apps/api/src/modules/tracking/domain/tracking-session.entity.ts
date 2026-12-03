import { randomUUID } from 'node:crypto';
import {
  type TrackingContextType,
  type TrackingSessionStatus,
  type TrackingSubjectType,
  TrackingDomainError,
} from './tracking.types';

export interface TrackingSessionProps {
  id: string;
  tenantId: string;
  subjectType: TrackingSubjectType;
  subjectId: string;
  contextType: TrackingContextType;
  contextId: string;
  vehicleId?: string;
  startedAt: Date;
  endedAt?: Date;
  authorizationReason: string;
  status: TrackingSessionStatus;
  createdAt: Date;
  updatedAt: Date;
}

export interface OpenTrackingSessionProps {
  id?: string;
  tenantId: string;
  subjectType: TrackingSubjectType;
  subjectId: string;
  contextType: TrackingContextType;
  contextId: string;
  vehicleId?: string;
  authorizationReason: string;
  now?: Date;
}

export class TrackingSession {
  private constructor(private props: TrackingSessionProps) {}

  static open(input: OpenTrackingSessionProps): TrackingSession {
    if (!input.authorizationReason || input.authorizationReason.trim().length < 3) {
      throw new TrackingDomainError(
        'LGPD authorization reason is required to open a tracking session',
        'TRACKING_AUTHORIZATION_REASON_REQUIRED',
      );
    }

    const now = input.now ?? new Date();
    return new TrackingSession({
      id: input.id ?? randomUUID(),
      tenantId: input.tenantId,
      subjectType: input.subjectType,
      subjectId: input.subjectId,
      contextType: input.contextType,
      contextId: input.contextId,
      vehicleId: input.vehicleId,
      startedAt: now,
      authorizationReason: input.authorizationReason.trim(),
      status: 'ACTIVE',
      createdAt: now,
      updatedAt: now,
    });
  }

  static reconstitute(props: TrackingSessionProps): TrackingSession {
    return new TrackingSession(props);
  }

  get id(): string {
    return this.props.id;
  }

  get tenantId(): string {
    return this.props.tenantId;
  }

  get subjectType(): TrackingSubjectType {
    return this.props.subjectType;
  }

  get subjectId(): string {
    return this.props.subjectId;
  }

  get contextType(): TrackingContextType {
    return this.props.contextType;
  }

  get contextId(): string {
    return this.props.contextId;
  }

  get vehicleId(): string | undefined {
    return this.props.vehicleId;
  }

  get startedAt(): Date {
    return this.props.startedAt;
  }

  get endedAt(): Date | undefined {
    return this.props.endedAt;
  }

  get authorizationReason(): string {
    return this.props.authorizationReason;
  }

  get status(): TrackingSessionStatus {
    return this.props.status;
  }

  get createdAt(): Date {
    return this.props.createdAt;
  }

  get updatedAt(): Date {
    return this.props.updatedAt;
  }

  isActive(): boolean {
    return this.props.status === 'ACTIVE';
  }

  assertCanIngest(): void {
    if (this.props.status !== 'ACTIVE') {
      throw new TrackingDomainError(
        `Tracking session ${this.props.id} is not active (status: ${this.props.status})`,
        'TRACKING_CONTEXT_NOT_ACTIVE',
      );
    }
  }

  close(now: Date = new Date()): void {
    if (this.props.status === 'CLOSED') {
      return;
    }
    this.props.status = 'CLOSED';
    this.props.endedAt = now;
    this.props.updatedAt = now;
  }
}
