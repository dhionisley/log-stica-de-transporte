import { randomUUID } from 'node:crypto';
import {
  type WorkServiceStatus,
  WorkServiceDomainError,
} from './work-service.types';

export interface WorkServiceProps {
  id: string;
  tenantId: string;
  clientCompanyId: string;
  employeeId: string;
  locationId: string;
  startsAt: Date;
  endsAt: Date;
  acceptanceDeadline: Date;
  status: WorkServiceStatus;
  createdBy?: string;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreateWorkServiceProps {
  id?: string;
  tenantId: string;
  clientCompanyId: string;
  employeeId: string;
  locationId: string;
  startsAt: Date;
  endsAt: Date;
  acceptanceDeadline: Date;
  createdBy?: string;
  now?: Date;
}

export class WorkService {
  private constructor(private props: WorkServiceProps) {}

  static create(props: CreateWorkServiceProps): WorkService {
    if (!props.tenantId || props.tenantId.trim().length === 0) {
      throw new WorkServiceDomainError('tenantId is required');
    }
    if (!props.clientCompanyId || props.clientCompanyId.trim().length === 0) {
      throw new WorkServiceDomainError('clientCompanyId is required');
    }
    if (!props.employeeId || props.employeeId.trim().length === 0) {
      throw new WorkServiceDomainError('employeeId is required');
    }
    if (!props.locationId || props.locationId.trim().length === 0) {
      throw new WorkServiceDomainError('locationId is required');
    }

    const now = props.now ?? new Date();
    if (!(props.startsAt instanceof Date) || Number.isNaN(props.startsAt.getTime())) {
      throw new WorkServiceDomainError('startsAt must be a valid date');
    }
    if (!(props.endsAt instanceof Date) || Number.isNaN(props.endsAt.getTime())) {
      throw new WorkServiceDomainError('endsAt must be a valid date');
    }
    if (!(props.acceptanceDeadline instanceof Date) || Number.isNaN(props.acceptanceDeadline.getTime())) {
      throw new WorkServiceDomainError('acceptanceDeadline must be a valid date');
    }

    if (props.startsAt.getTime() <= now.getTime()) {
      throw new WorkServiceDomainError('startsAt must be in the future');
    }
    if (props.endsAt.getTime() <= props.startsAt.getTime()) {
      throw new WorkServiceDomainError('endsAt must be after startsAt');
    }
    if (props.acceptanceDeadline.getTime() <= now.getTime()) {
      throw new WorkServiceDomainError('acceptanceDeadline must be in the future');
    }
    if (props.acceptanceDeadline.getTime() > props.startsAt.getTime()) {
      throw new WorkServiceDomainError('acceptanceDeadline cannot be after startsAt');
    }

    return new WorkService({
      id: props.id ?? randomUUID(),
      tenantId: props.tenantId,
      clientCompanyId: props.clientCompanyId,
      employeeId: props.employeeId,
      locationId: props.locationId,
      startsAt: props.startsAt,
      endsAt: props.endsAt,
      acceptanceDeadline: props.acceptanceDeadline,
      status: 'OFFERED',
      createdBy: props.createdBy,
      version: 1,
      createdAt: now,
      updatedAt: now,
    });
  }

  static reconstitute(props: WorkServiceProps): WorkService {
    return new WorkService(props);
  }

  get id(): string {
    return this.props.id;
  }

  get tenantId(): string {
    return this.props.tenantId;
  }

  get clientCompanyId(): string {
    return this.props.clientCompanyId;
  }

  get employeeId(): string {
    return this.props.employeeId;
  }

  get locationId(): string {
    return this.props.locationId;
  }

  get startsAt(): Date {
    return this.props.startsAt;
  }

  get endsAt(): Date {
    return this.props.endsAt;
  }

  get acceptanceDeadline(): Date {
    return this.props.acceptanceDeadline;
  }

  get status(): WorkServiceStatus {
    return this.props.status;
  }

  get createdBy(): string | undefined {
    return this.props.createdBy;
  }

  get version(): number {
    return this.props.version;
  }

  get createdAt(): Date {
    return this.props.createdAt;
  }

  get updatedAt(): Date {
    return this.props.updatedAt;
  }

  isOfferExpired(atDate: Date = new Date()): boolean {
    return (
      this.props.status === 'OFFERED' &&
      atDate.getTime() > this.props.acceptanceDeadline.getTime()
    );
  }

  effectiveStatus(atDate: Date = new Date()): WorkServiceStatus {
    if (this.isOfferExpired(atDate)) {
      return 'EXPIRED';
    }
    return this.props.status;
  }

  accept(atDate: Date = new Date()): void {
    if (this.props.status !== 'OFFERED') {
      throw new WorkServiceDomainError(`Cannot accept work service in status ${this.props.status}`);
    }
    if (this.isOfferExpired(atDate)) {
      this.props.status = 'EXPIRED';
      this.props.updatedAt = atDate;
      throw new WorkServiceDomainError('Work service offer has expired');
    }
    this.props.status = 'ACCEPTED';
    this.props.updatedAt = atDate;
  }

  refuse(atDate: Date = new Date()): void {
    if (this.props.status !== 'OFFERED') {
      throw new WorkServiceDomainError(`Cannot refuse work service in status ${this.props.status}`);
    }
    if (this.isOfferExpired(atDate)) {
      this.props.status = 'EXPIRED';
      this.props.updatedAt = atDate;
      throw new WorkServiceDomainError('Work service offer has expired');
    }
    this.props.status = 'REFUSED';
    this.props.updatedAt = atDate;
  }

  expire(atDate: Date = new Date()): void {
    if (this.props.status !== 'OFFERED') {
      throw new WorkServiceDomainError(`Cannot expire work service in status ${this.props.status}`);
    }
    this.props.status = 'EXPIRED';
    this.props.updatedAt = atDate;
  }

  cancel(atDate: Date = new Date()): void {
    if (this.props.status === 'COMPLETED' || this.props.status === 'CANCELLED') {
      throw new WorkServiceDomainError(`Cannot cancel work service in status ${this.props.status}`);
    }
    this.props.status = 'CANCELLED';
    this.props.updatedAt = atDate;
  }

  complete(atDate: Date = new Date()): void {
    if (this.props.status !== 'ACCEPTED') {
      throw new WorkServiceDomainError(`Cannot complete work service in status ${this.props.status}`);
    }
    this.props.status = 'COMPLETED';
    this.props.updatedAt = atDate;
  }

  toJSON(): WorkServiceProps {
    return { ...this.props };
  }
}
