import { randomUUID } from 'node:crypto';
import {
  type RequestVersionChangeRecord,
  type RequestedPassengerInput,
  type RequestedPassengerRecord,
  TransportRequestDomainError,
} from './transport-request.types';

export interface TransportRequestVersionProps {
  id: string;
  tenantId: string;
  transportRequestId: string;
  versionNo: number;
  requestedPickupAt: Date;
  requestedArrivalAt?: Date;
  pickupLocationId?: string;
  destinationLocationId?: string;
  changeSummary?: string;
  createdBy?: string;
  payloadSnapshot: Record<string, unknown>;
  passengers: RequestedPassengerRecord[];
  changes: RequestVersionChangeRecord[];
  createdAt: Date;
}

export interface CreateTransportRequestVersionProps {
  id?: string;
  tenantId: string;
  transportRequestId: string;
  versionNo: number;
  requestedPickupAt: Date;
  requestedArrivalAt?: Date;
  pickupLocationId?: string;
  destinationLocationId?: string;
  changeSummary?: string;
  createdBy?: string;
  passengers: RequestedPassengerInput[];
  changes?: Array<{ fieldPath: string; oldValue: unknown; newValue: unknown }>;
  now?: Date;
}

export class TransportRequestVersion {
  private constructor(private readonly props: TransportRequestVersionProps) {}

  static create(props: CreateTransportRequestVersionProps): TransportRequestVersion {
    if (!props.tenantId || props.tenantId.trim().length === 0) {
      throw new TransportRequestDomainError('tenantId is required');
    }
    if (!props.transportRequestId || props.transportRequestId.trim().length === 0) {
      throw new TransportRequestDomainError('transportRequestId is required');
    }
    if (!Number.isInteger(props.versionNo) || props.versionNo < 1) {
      throw new TransportRequestDomainError('versionNo must be a positive integer');
    }
    if (
      !(props.requestedPickupAt instanceof Date) ||
      Number.isNaN(props.requestedPickupAt.getTime())
    ) {
      throw new TransportRequestDomainError('requestedPickupAt must be a valid date');
    }
    if (props.requestedArrivalAt !== undefined) {
      if (
        !(props.requestedArrivalAt instanceof Date) ||
        Number.isNaN(props.requestedArrivalAt.getTime())
      ) {
        throw new TransportRequestDomainError('requestedArrivalAt must be a valid date');
      }
      if (props.requestedArrivalAt.getTime() <= props.requestedPickupAt.getTime()) {
        throw new TransportRequestDomainError('requestedArrivalAt must be after requestedPickupAt');
      }
    }

    if (!Array.isArray(props.passengers) || props.passengers.length === 0) {
      throw new TransportRequestDomainError('At least one passenger is required');
    }

    const seenEmployees = new Set<string>();
    const now = props.now ?? new Date();
    const versionId = props.id ?? randomUUID();

    const passengers: RequestedPassengerRecord[] = props.passengers.map((p) => {
      if (!p.employeeId || p.employeeId.trim().length === 0) {
        throw new TransportRequestDomainError('Passenger employeeId is required');
      }
      if (seenEmployees.has(p.employeeId)) {
        throw new TransportRequestDomainError(`Duplicate passenger employeeId: ${p.employeeId}`);
      }
      seenEmployees.add(p.employeeId);
      return {
        id: randomUUID(),
        tenantId: props.tenantId,
        requestVersionId: versionId,
        employeeId: p.employeeId,
        pickupLocationId: p.pickupLocationId,
        destinationLocationId: p.destinationLocationId,
        specialRequirements: p.specialRequirements ? { ...p.specialRequirements } : {},
        createdAt: now,
      };
    });

    const changes: RequestVersionChangeRecord[] = (props.changes ?? []).map((c) => ({
      id: randomUUID(),
      tenantId: props.tenantId,
      requestVersionId: versionId,
      fieldPath: c.fieldPath,
      oldValue: c.oldValue ?? null,
      newValue: c.newValue ?? null,
      createdAt: now,
    }));

    const payloadSnapshot: Record<string, unknown> = {
      requestedPickupAt: props.requestedPickupAt.toISOString(),
      requestedArrivalAt: props.requestedArrivalAt?.toISOString() ?? null,
      pickupLocationId: props.pickupLocationId ?? null,
      destinationLocationId: props.destinationLocationId ?? null,
      passengers: passengers.map((p) => ({
        employeeId: p.employeeId,
        pickupLocationId: p.pickupLocationId ?? null,
        destinationLocationId: p.destinationLocationId ?? null,
        specialRequirements: p.specialRequirements,
      })),
    };

    return new TransportRequestVersion({
      id: versionId,
      tenantId: props.tenantId,
      transportRequestId: props.transportRequestId,
      versionNo: props.versionNo,
      requestedPickupAt: props.requestedPickupAt,
      requestedArrivalAt: props.requestedArrivalAt,
      pickupLocationId: props.pickupLocationId,
      destinationLocationId: props.destinationLocationId,
      changeSummary: props.changeSummary?.trim() || undefined,
      createdBy: props.createdBy,
      payloadSnapshot,
      passengers,
      changes,
      createdAt: now,
    });
  }

  static reconstitute(props: TransportRequestVersionProps): TransportRequestVersion {
    return new TransportRequestVersion(props);
  }

  get id(): string {
    return this.props.id;
  }

  get tenantId(): string {
    return this.props.tenantId;
  }

  get transportRequestId(): string {
    return this.props.transportRequestId;
  }

  get versionNo(): number {
    return this.props.versionNo;
  }

  get requestedPickupAt(): Date {
    return this.props.requestedPickupAt;
  }

  get requestedArrivalAt(): Date | undefined {
    return this.props.requestedArrivalAt;
  }

  get pickupLocationId(): string | undefined {
    return this.props.pickupLocationId;
  }

  get destinationLocationId(): string | undefined {
    return this.props.destinationLocationId;
  }

  get changeSummary(): string | undefined {
    return this.props.changeSummary;
  }

  get createdBy(): string | undefined {
    return this.props.createdBy;
  }

  get payloadSnapshot(): Record<string, unknown> {
    return { ...this.props.payloadSnapshot };
  }

  get passengers(): RequestedPassengerRecord[] {
    return this.props.passengers.map((p) => ({
      ...p,
      specialRequirements: { ...p.specialRequirements },
    }));
  }

  get changes(): RequestVersionChangeRecord[] {
    return this.props.changes.map((c) => ({ ...c }));
  }

  get createdAt(): Date {
    return this.props.createdAt;
  }
}
