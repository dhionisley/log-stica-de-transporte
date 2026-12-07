import { randomUUID } from 'node:crypto';
import {
  type OccurrenceCategory,
  type OccurrenceSeverity,
  type OccurrenceStatus,
  SafetyDomainError,
} from './safety.types';

export interface OccurrenceProps {
  id: string;
  tenantId: string;
  tripId?: string;
  vehicleId?: string;
  driverId?: string;
  employeeId?: string;
  category: OccurrenceCategory;
  severity: OccurrenceSeverity;
  status: OccurrenceStatus;
  description: string;
  latitude?: number;
  longitude?: number;
  occurredAt: Date;
  openedBy?: string;
  version: number;
}

export class Occurrence {
  private constructor(private props: OccurrenceProps) {}

  static open(input: {
    id?: string;
    tenantId: string;
    tripId?: string;
    vehicleId?: string;
    driverId?: string;
    employeeId?: string;
    category: OccurrenceCategory;
    severity: OccurrenceSeverity;
    description: string;
    latitude?: number;
    longitude?: number;
    openedBy?: string;
    now?: Date;
  }): Occurrence {
    if (!input.description || input.description.trim().length < 3) {
      throw new SafetyDomainError('Occurrence description must be at least 3 chars', 'INVALID_DESCRIPTION');
    }

    return new Occurrence({
      id: input.id ?? randomUUID(),
      tenantId: input.tenantId,
      tripId: input.tripId,
      vehicleId: input.vehicleId,
      driverId: input.driverId,
      employeeId: input.employeeId,
      category: input.category,
      severity: input.severity,
      status: 'OPEN',
      description: input.description.trim(),
      latitude: input.latitude,
      longitude: input.longitude,
      occurredAt: input.now ?? new Date(),
      openedBy: input.openedBy,
      version: 1,
    });
  }

  static reconstitute(props: OccurrenceProps): Occurrence {
    return new Occurrence(props);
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

  get driverId(): string | undefined {
    return this.props.driverId;
  }

  get employeeId(): string | undefined {
    return this.props.employeeId;
  }

  get category(): OccurrenceCategory {
    return this.props.category;
  }

  get severity(): OccurrenceSeverity {
    return this.props.severity;
  }

  get status(): OccurrenceStatus {
    return this.props.status;
  }

  get description(): string {
    return this.props.description;
  }

  get latitude(): number | undefined {
    return this.props.latitude;
  }

  get longitude(): number | undefined {
    return this.props.longitude;
  }

  get occurredAt(): Date {
    return this.props.occurredAt;
  }

  get openedBy(): string | undefined {
    return this.props.openedBy;
  }

  get version(): number {
    return this.props.version;
  }

  acknowledge(): void {
    if (this.props.status !== 'OPEN') {
      throw new SafetyDomainError(
        `Cannot acknowledge occurrence in status ${this.props.status}`,
        'INVALID_OCCURRENCE_TRANSITION',
      );
    }
    this.props.status = 'IN_ANALYSIS';
  }

  resolve(): void {
    if (this.props.status !== 'OPEN' && this.props.status !== 'IN_ANALYSIS') {
      throw new SafetyDomainError(
        `Cannot resolve occurrence in status ${this.props.status}`,
        'INVALID_OCCURRENCE_TRANSITION',
      );
    }
    this.props.status = 'RESOLVED';
  }

  close(): void {
    if (this.props.status !== 'RESOLVED') {
      throw new SafetyDomainError(
        'Occurrence must be RESOLVED before formal closure',
        'OCCURRENCE_NOT_RESOLVED',
      );
    }
    this.props.status = 'CLOSED';
  }
}
