import { randomUUID } from 'node:crypto';
import { type AssignmentStatus, TripDomainError } from './trip.types';

export interface DriverAssignmentProps {
  id: string;
  tenantId: string;
  tripId: string;
  driverId: string;
  effectiveFrom: Date;
  effectiveTo?: Date;
  status: AssignmentStatus;
  eligibilitySnapshot: Record<string, unknown>;
  assignedBy?: string;
  reason?: string;
  createdAt: Date;
}

export class DriverAssignment {
  private constructor(private props: DriverAssignmentProps) {}

  static create(props: {
    id?: string;
    tenantId: string;
    tripId: string;
    driverId: string;
    eligibilitySnapshot: Record<string, unknown>;
    assignedBy?: string;
    reason?: string;
    now?: Date;
  }): DriverAssignment {
    const now = props.now ?? new Date();
    return new DriverAssignment({
      id: props.id ?? randomUUID(),
      tenantId: props.tenantId,
      tripId: props.tripId,
      driverId: props.driverId,
      effectiveFrom: now,
      status: 'ACTIVE',
      eligibilitySnapshot: { ...props.eligibilitySnapshot },
      assignedBy: props.assignedBy,
      reason: props.reason?.trim() || undefined,
      createdAt: now,
    });
  }

  static reconstitute(props: DriverAssignmentProps): DriverAssignment {
    return new DriverAssignment(props);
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

  get driverId(): string {
    return this.props.driverId;
  }

  get effectiveFrom(): Date {
    return this.props.effectiveFrom;
  }

  get effectiveTo(): Date | undefined {
    return this.props.effectiveTo;
  }

  get status(): AssignmentStatus {
    return this.props.status;
  }

  get eligibilitySnapshot(): Record<string, unknown> {
    return { ...this.props.eligibilitySnapshot };
  }

  get assignedBy(): string | undefined {
    return this.props.assignedBy;
  }

  get reason(): string | undefined {
    return this.props.reason;
  }

  get createdAt(): Date {
    return this.props.createdAt;
  }

  markReplaced(now: Date = new Date()): void {
    if (this.props.status !== 'ACTIVE') {
      throw new TripDomainError('Only an ACTIVE driver assignment can be replaced');
    }
    this.props.status = 'REPLACED';
    this.props.effectiveTo = now;
  }
}

export interface VehicleAssignmentProps {
  id: string;
  tenantId: string;
  tripId: string;
  vehicleId: string;
  effectiveFrom: Date;
  effectiveTo?: Date;
  status: AssignmentStatus;
  capacitySnapshot: number;
  assignedBy?: string;
  reason?: string;
  createdAt: Date;
}

export class VehicleAssignment {
  private constructor(private props: VehicleAssignmentProps) {}

  static create(props: {
    id?: string;
    tenantId: string;
    tripId: string;
    vehicleId: string;
    capacitySnapshot: number;
    assignedBy?: string;
    reason?: string;
    now?: Date;
  }): VehicleAssignment {
    if (!Number.isInteger(props.capacitySnapshot) || props.capacitySnapshot <= 0) {
      throw new TripDomainError('capacitySnapshot must be a positive integer');
    }
    const now = props.now ?? new Date();
    return new VehicleAssignment({
      id: props.id ?? randomUUID(),
      tenantId: props.tenantId,
      tripId: props.tripId,
      vehicleId: props.vehicleId,
      effectiveFrom: now,
      status: 'ACTIVE',
      capacitySnapshot: props.capacitySnapshot,
      assignedBy: props.assignedBy,
      reason: props.reason?.trim() || undefined,
      createdAt: now,
    });
  }

  static reconstitute(props: VehicleAssignmentProps): VehicleAssignment {
    return new VehicleAssignment(props);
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

  get vehicleId(): string {
    return this.props.vehicleId;
  }

  get effectiveFrom(): Date {
    return this.props.effectiveFrom;
  }

  get effectiveTo(): Date | undefined {
    return this.props.effectiveTo;
  }

  get status(): AssignmentStatus {
    return this.props.status;
  }

  get capacitySnapshot(): number {
    return this.props.capacitySnapshot;
  }

  get assignedBy(): string | undefined {
    return this.props.assignedBy;
  }

  get reason(): string | undefined {
    return this.props.reason;
  }

  get createdAt(): Date {
    return this.props.createdAt;
  }

  markReplaced(now: Date = new Date()): void {
    if (this.props.status !== 'ACTIVE') {
      throw new TripDomainError('Only an ACTIVE vehicle assignment can be replaced');
    }
    this.props.status = 'REPLACED';
    this.props.effectiveTo = now;
  }
}
