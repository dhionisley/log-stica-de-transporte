import { randomUUID } from 'node:crypto';
import {
  type InspectionItemInput,
  type InspectionStatus,
  FleetOperationsDomainError,
} from './fleet-operations.types';

const ISO_WEEK_REGEX = /^\d{4}-W(0[1-9]|[1-4]\d|5[0-3])$/;

export interface VehicleInspectionProps {
  id: string;
  tenantId: string;
  vehicleId: string;
  inspectionWeek: string;
  driverId: string;
  odometer: number;
  status: InspectionStatus;
  items: InspectionItemInput[];
  submittedAt: Date;
  reviewedBy?: string;
  reviewedAt?: Date;
  reviewNotes?: string;
  version: number;
}

export class VehicleInspection {
  private constructor(private props: VehicleInspectionProps) {}

  static submit(input: {
    id?: string;
    tenantId: string;
    vehicleId: string;
    inspectionWeek: string;
    driverId: string;
    odometer: number;
    items: InspectionItemInput[];
    now?: Date;
  }): VehicleInspection {
    if (!ISO_WEEK_REGEX.test(input.inspectionWeek)) {
      throw new FleetOperationsDomainError(
        `Invalid ISO inspectionWeek format "${input.inspectionWeek}" (expected YYYY-Www)`,
        'INVALID_INSPECTION_WEEK',
      );
    }
    if (!Number.isInteger(input.odometer) || input.odometer < 0) {
      throw new FleetOperationsDomainError('Odometer must be a non-negative integer', 'INVALID_ODOMETER');
    }
    if (!input.items || input.items.length === 0) {
      throw new FleetOperationsDomainError(
        'Inspection must contain at least one checklist item',
        'EMPTY_INSPECTION_ITEMS',
      );
    }

    const hasCritical = input.items.some(
      (i) => i.result === 'CRITICAL_FAILURE' || i.severity === 'CRITICAL',
    );
    const hasNonCriticalIssue = input.items.some(
      (i) => i.result === 'ISSUE' || i.severity === 'NON_CRITICAL',
    );

    const status: InspectionStatus = hasCritical
      ? 'FAILED_CRITICAL'
      : hasNonCriticalIssue
        ? 'VALID_WITH_FINDINGS'
        : 'VALID';

    return new VehicleInspection({
      id: input.id ?? randomUUID(),
      tenantId: input.tenantId,
      vehicleId: input.vehicleId,
      inspectionWeek: input.inspectionWeek,
      driverId: input.driverId,
      odometer: input.odometer,
      status,
      items: input.items,
      submittedAt: input.now ?? new Date(),
      version: 1,
    });
  }

  static reconstitute(props: VehicleInspectionProps): VehicleInspection {
    return new VehicleInspection(props);
  }

  get id(): string {
    return this.props.id;
  }

  get tenantId(): string {
    return this.props.tenantId;
  }

  get vehicleId(): string {
    return this.props.vehicleId;
  }

  get inspectionWeek(): string {
    return this.props.inspectionWeek;
  }

  get driverId(): string {
    return this.props.driverId;
  }

  get odometer(): number {
    return this.props.odometer;
  }

  get status(): InspectionStatus {
    return this.props.status;
  }

  get items(): InspectionItemInput[] {
    return this.props.items;
  }

  get submittedAt(): Date {
    return this.props.submittedAt;
  }

  get reviewedBy(): string | undefined {
    return this.props.reviewedBy;
  }

  get reviewedAt(): Date | undefined {
    return this.props.reviewedAt;
  }

  get reviewNotes(): string | undefined {
    return this.props.reviewNotes;
  }

  get version(): number {
    return this.props.version;
  }

  requiresVehicleBlock(): boolean {
    return this.props.status === 'FAILED_CRITICAL';
  }

  review(decisionStatus: 'VALID' | 'VALID_WITH_FINDINGS' | 'FAILED_CRITICAL', reviewerId?: string, notes?: string, now: Date = new Date()): void {
    this.props.status = decisionStatus;
    this.props.reviewedBy = reviewerId;
    this.props.reviewedAt = now;
    this.props.reviewNotes = notes?.trim();
  }
}
