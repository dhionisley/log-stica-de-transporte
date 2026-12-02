import { randomUUID } from 'node:crypto';
import {
  type WithdrawalStatus,
  WorkServiceDomainError,
} from './work-service.types';

export interface WithdrawalRequestProps {
  id: string;
  tenantId: string;
  workServiceId: string;
  requestedBy: string;
  reason: string;
  status: WithdrawalStatus;
  reviewedBy?: string;
  reviewedAt?: Date;
  reviewReason?: string;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreateWithdrawalRequestProps {
  id?: string;
  tenantId: string;
  workServiceId: string;
  requestedBy: string;
  reason: string;
}

export class WithdrawalRequest {
  private constructor(private props: WithdrawalRequestProps) {}

  static create(props: CreateWithdrawalRequestProps): WithdrawalRequest {
    if (!props.tenantId || props.tenantId.trim().length === 0) {
      throw new WorkServiceDomainError('tenantId is required');
    }
    if (!props.workServiceId || props.workServiceId.trim().length === 0) {
      throw new WorkServiceDomainError('workServiceId is required');
    }
    if (!props.requestedBy || props.requestedBy.trim().length === 0) {
      throw new WorkServiceDomainError('requestedBy is required');
    }
    const reason = props.reason?.trim();
    if (!reason || reason.length === 0) {
      throw new WorkServiceDomainError('Withdrawal reason is required');
    }

    const now = new Date();
    return new WithdrawalRequest({
      id: props.id ?? randomUUID(),
      tenantId: props.tenantId,
      workServiceId: props.workServiceId,
      requestedBy: props.requestedBy,
      reason,
      status: 'PENDING',
      version: 1,
      createdAt: now,
      updatedAt: now,
    });
  }

  static reconstitute(props: WithdrawalRequestProps): WithdrawalRequest {
    return new WithdrawalRequest(props);
  }

  get id(): string {
    return this.props.id;
  }

  get tenantId(): string {
    return this.props.tenantId;
  }

  get workServiceId(): string {
    return this.props.workServiceId;
  }

  get requestedBy(): string {
    return this.props.requestedBy;
  }

  get reason(): string {
    return this.props.reason;
  }

  get status(): WithdrawalStatus {
    return this.props.status;
  }

  get reviewedBy(): string | undefined {
    return this.props.reviewedBy;
  }

  get reviewedAt(): Date | undefined {
    return this.props.reviewedAt;
  }

  get reviewReason(): string | undefined {
    return this.props.reviewReason;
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

  approve(reviewerId: string, reviewReason?: string): void {
    if (this.props.status !== 'PENDING') {
      throw new WorkServiceDomainError(`Cannot approve withdrawal request in status ${this.props.status}`);
    }
    this.props.status = 'APPROVED';
    this.props.reviewedBy = reviewerId;
    this.props.reviewedAt = new Date();
    this.props.reviewReason = reviewReason?.trim() || undefined;
    this.props.updatedAt = new Date();
  }

  reject(reviewerId: string, reviewReason: string): void {
    if (this.props.status !== 'PENDING') {
      throw new WorkServiceDomainError(`Cannot reject withdrawal request in status ${this.props.status}`);
    }
    const reason = reviewReason?.trim();
    if (!reason || reason.length === 0) {
      throw new WorkServiceDomainError('Rejection reason is required');
    }
    this.props.status = 'REJECTED';
    this.props.reviewedBy = reviewerId;
    this.props.reviewedAt = new Date();
    this.props.reviewReason = reason;
    this.props.updatedAt = new Date();
  }

  toJSON(): WithdrawalRequestProps {
    return { ...this.props };
  }
}
