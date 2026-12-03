import { randomUUID } from 'node:crypto';
import {
  type OperationalAlertSeverity,
  type OperationalAlertStatus,
  type OperationalAlertType,
  OperationsCenterDomainError,
} from './operations-center.types';

export interface OperationalAlertProps {
  id: string;
  tenantId: string;
  tripId?: string;
  vehicleId?: string;
  alertType: OperationalAlertType;
  severity: OperationalAlertSeverity;
  status: OperationalAlertStatus;
  detectedAt: Date;
  acknowledgedAt?: Date;
  acknowledgedBy?: string;
  resolvedAt?: Date;
  resolvedBy?: string;
  resolutionNote?: string;
  detectorVersion?: string;
  evidence: Record<string, unknown>;
  version: number;
}

export interface OpenAlertInput {
  id?: string;
  tenantId: string;
  tripId?: string;
  vehicleId?: string;
  alertType: OperationalAlertType;
  severity: OperationalAlertSeverity;
  detectorVersion?: string;
  evidence?: Record<string, unknown>;
  now?: Date;
}

export class OperationalAlert {
  private constructor(private props: OperationalAlertProps) {}

  static open(input: OpenAlertInput): OperationalAlert {
    const now = input.now ?? new Date();
    return new OperationalAlert({
      id: input.id ?? randomUUID(),
      tenantId: input.tenantId,
      tripId: input.tripId,
      vehicleId: input.vehicleId,
      alertType: input.alertType,
      severity: input.severity,
      status: 'OPEN',
      detectedAt: now,
      detectorVersion: input.detectorVersion ?? 'v1',
      evidence: input.evidence ?? {},
      version: 1,
    });
  }

  static reconstitute(props: OperationalAlertProps): OperationalAlert {
    return new OperationalAlert(props);
  }

  get id(): string {
    return this.props.id;
  }

  get tenantId(): string {
    return this.props.tenantId;
  }

  get tripId(): string | undefined {
    return this.props.tripId;
  }

  get vehicleId(): string | undefined {
    return this.props.vehicleId;
  }

  get alertType(): OperationalAlertType {
    return this.props.alertType;
  }

  get severity(): OperationalAlertSeverity {
    return this.props.severity;
  }

  get status(): OperationalAlertStatus {
    return this.props.status;
  }

  get detectedAt(): Date {
    return this.props.detectedAt;
  }

  get acknowledgedAt(): Date | undefined {
    return this.props.acknowledgedAt;
  }

  get acknowledgedBy(): string | undefined {
    return this.props.acknowledgedBy;
  }

  get resolvedAt(): Date | undefined {
    return this.props.resolvedAt;
  }

  get resolvedBy(): string | undefined {
    return this.props.resolvedBy;
  }

  get resolutionNote(): string | undefined {
    return this.props.resolutionNote;
  }

  get detectorVersion(): string | undefined {
    return this.props.detectorVersion;
  }

  get evidence(): Record<string, unknown> {
    return this.props.evidence;
  }

  get version(): number {
    return this.props.version;
  }

  acknowledge(actorId?: string, now: Date = new Date()): void {
    if (this.props.status === 'RESOLVED') {
      throw new OperationsCenterDomainError(
        'Cannot acknowledge an already resolved alert',
        'ALERT_ALREADY_RESOLVED',
      );
    }
    if (this.props.status === 'ACKNOWLEDGED') {
      return;
    }
    this.props.status = 'ACKNOWLEDGED';
    this.props.acknowledgedAt = now;
    this.props.acknowledgedBy = actorId;
  }

  resolve(resolutionNote: string, actorId?: string, now: Date = new Date()): void {
    if (this.props.status === 'RESOLVED') {
      throw new OperationsCenterDomainError(
        'Alert is already resolved',
        'ALERT_ALREADY_RESOLVED',
      );
    }
    if (!resolutionNote || resolutionNote.trim().length < 3) {
      throw new OperationsCenterDomainError(
        'Resolution note is required (min 3 chars)',
        'RESOLUTION_NOTE_REQUIRED',
      );
    }
    this.props.status = 'RESOLVED';
    this.props.resolvedAt = now;
    this.props.resolvedBy = actorId;
    this.props.resolutionNote = resolutionNote.trim();
  }
}
