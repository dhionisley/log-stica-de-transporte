import { randomUUID } from 'node:crypto';
import {
  type RequestedPassengerInput,
  type TransportRequestStatus,
  StaleTransportRequestVersionError,
  TransportRequestDomainError,
} from './transport-request.types';
import { TransportRequestVersion } from './transport-request-version.entity';
import { RequestVersionDiffCalculator } from './request-version-diff.calculator';

export interface TransportRequestProps {
  id: string;
  tenantId: string;
  clientCompanyId: string;
  currentVersionNo: number;
  status: TransportRequestStatus;
  submittedBy?: string;
  submittedAt?: Date;
  confirmedBy?: string;
  confirmedAt?: Date;
  rejectedBy?: string;
  rejectedAt?: Date;
  rejectionReason?: string;
  cancelledBy?: string;
  cancelledAt?: Date;
  cancellationReason?: string;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreateTransportRequestProps {
  id?: string;
  tenantId: string;
  clientCompanyId: string;
  requestedPickupAt: Date;
  requestedArrivalAt?: Date;
  pickupLocationId?: string;
  destinationLocationId?: string;
  passengers: RequestedPassengerInput[];
  createdBy?: string;
  now?: Date;
}

export interface ReviseTransportRequestProps {
  requestedPickupAt: Date;
  requestedArrivalAt?: Date;
  pickupLocationId?: string;
  destinationLocationId?: string;
  passengers: RequestedPassengerInput[];
  changeSummary?: string;
  revisedBy?: string;
  now?: Date;
}

export class TransportRequest {
  private constructor(private props: TransportRequestProps) {}

  static create(props: CreateTransportRequestProps): {
    request: TransportRequest;
    initialVersion: TransportRequestVersion;
  } {
    if (!props.tenantId || props.tenantId.trim().length === 0) {
      throw new TransportRequestDomainError('tenantId is required');
    }
    if (!props.clientCompanyId || props.clientCompanyId.trim().length === 0) {
      throw new TransportRequestDomainError('clientCompanyId is required');
    }

    const now = props.now ?? new Date();
    const requestId = props.id ?? randomUUID();

    const initialVersion = TransportRequestVersion.create({
      tenantId: props.tenantId,
      transportRequestId: requestId,
      versionNo: 1,
      requestedPickupAt: props.requestedPickupAt,
      requestedArrivalAt: props.requestedArrivalAt,
      pickupLocationId: props.pickupLocationId,
      destinationLocationId: props.destinationLocationId,
      passengers: props.passengers,
      createdBy: props.createdBy,
      now,
    });

    const request = new TransportRequest({
      id: requestId,
      tenantId: props.tenantId,
      clientCompanyId: props.clientCompanyId,
      currentVersionNo: 1,
      status: 'DRAFT',
      version: 1,
      createdAt: now,
      updatedAt: now,
    });

    return { request, initialVersion };
  }

  static reconstitute(props: TransportRequestProps): TransportRequest {
    return new TransportRequest(props);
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

  get currentVersionNo(): number {
    return this.props.currentVersionNo;
  }

  get status(): TransportRequestStatus {
    return this.props.status;
  }

  get submittedBy(): string | undefined {
    return this.props.submittedBy;
  }

  get submittedAt(): Date | undefined {
    return this.props.submittedAt;
  }

  get confirmedBy(): string | undefined {
    return this.props.confirmedBy;
  }

  get confirmedAt(): Date | undefined {
    return this.props.confirmedAt;
  }

  get rejectedBy(): string | undefined {
    return this.props.rejectedBy;
  }

  get rejectedAt(): Date | undefined {
    return this.props.rejectedAt;
  }

  get rejectionReason(): string | undefined {
    return this.props.rejectionReason;
  }

  get cancelledBy(): string | undefined {
    return this.props.cancelledBy;
  }

  get cancelledAt(): Date | undefined {
    return this.props.cancelledAt;
  }

  get cancellationReason(): string | undefined {
    return this.props.cancellationReason;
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

  submit(actorId?: string, now: Date = new Date()): void {
    if (this.props.status !== 'DRAFT') {
      throw new TransportRequestDomainError(
        `Cannot submit transport request in status ${this.props.status}`,
      );
    }
    this.props.status = 'SUBMITTED';
    this.props.submittedBy = actorId;
    this.props.submittedAt = now;
    this.props.updatedAt = now;
  }

  /**
   * Cria uma nova versão imutável da solicitação (permitido apenas em DRAFT ou SUBMITTED).
   * Em CONFIRMED, REJECTED ou CANCELLED a revisão é bloqueada.
   */
  revise(
    previousVersion: TransportRequestVersion,
    props: ReviseTransportRequestProps,
  ): TransportRequestVersion {
    if (this.props.status !== 'DRAFT' && this.props.status !== 'SUBMITTED') {
      throw new TransportRequestDomainError(
        `Cannot revise transport request in status ${this.props.status}`,
      );
    }

    const now = props.now ?? new Date();
    const nextVersionNo = this.props.currentVersionNo + 1;

    const draftNext = TransportRequestVersion.create({
      tenantId: this.props.tenantId,
      transportRequestId: this.props.id,
      versionNo: nextVersionNo,
      requestedPickupAt: props.requestedPickupAt,
      requestedArrivalAt: props.requestedArrivalAt,
      pickupLocationId: props.pickupLocationId,
      destinationLocationId: props.destinationLocationId,
      changeSummary: props.changeSummary,
      createdBy: props.revisedBy,
      passengers: props.passengers,
      now,
    });

    const computedChanges = RequestVersionDiffCalculator.computeDiff(previousVersion, draftNext);

    const newVersion = TransportRequestVersion.create({
      id: draftNext.id,
      tenantId: this.props.tenantId,
      transportRequestId: this.props.id,
      versionNo: nextVersionNo,
      requestedPickupAt: props.requestedPickupAt,
      requestedArrivalAt: props.requestedArrivalAt,
      pickupLocationId: props.pickupLocationId,
      destinationLocationId: props.destinationLocationId,
      changeSummary: props.changeSummary,
      createdBy: props.revisedBy,
      passengers: props.passengers,
      changes: computedChanges,
      now,
    });

    this.props.currentVersionNo = nextVersionNo;
    this.props.updatedAt = now;

    return newVersion;
  }

  /**
   * Confirma somente a versão corrente (`expectedVersionNo === currentVersionNo`).
   * Revisões concorrentes invalidam a confirmação de versões anteriores.
   */
  confirm(expectedVersionNo: number, actorId?: string, now: Date = new Date()): void {
    if (this.props.status !== 'SUBMITTED') {
      throw new TransportRequestDomainError(
        `Cannot confirm transport request in status ${this.props.status}`,
      );
    }
    if (expectedVersionNo !== this.props.currentVersionNo) {
      throw new StaleTransportRequestVersionError(
        this.props.id,
        expectedVersionNo,
        this.props.currentVersionNo,
      );
    }

    this.props.status = 'CONFIRMED';
    this.props.confirmedBy = actorId;
    this.props.confirmedAt = now;
    this.props.updatedAt = now;
  }

  /**
   * Rejeita a solicitação submetida validando a versão corrente e motivo obrigatório.
   */
  reject(
    expectedVersionNo: number,
    reason: string,
    actorId?: string,
    now: Date = new Date(),
  ): void {
    if (this.props.status !== 'SUBMITTED') {
      throw new TransportRequestDomainError(
        `Cannot reject transport request in status ${this.props.status}`,
      );
    }
    if (expectedVersionNo !== this.props.currentVersionNo) {
      throw new StaleTransportRequestVersionError(
        this.props.id,
        expectedVersionNo,
        this.props.currentVersionNo,
      );
    }
    const trimmedReason = reason?.trim();
    if (!trimmedReason || trimmedReason.length === 0) {
      throw new TransportRequestDomainError('Rejection reason is required');
    }

    this.props.status = 'REJECTED';
    this.props.rejectedBy = actorId;
    this.props.rejectedAt = now;
    this.props.rejectionReason = trimmedReason;
    this.props.updatedAt = now;
  }

  cancel(reason?: string, actorId?: string, now: Date = new Date()): void {
    if (
      this.props.status === 'CONFIRMED' ||
      this.props.status === 'REJECTED' ||
      this.props.status === 'CANCELLED'
    ) {
      throw new TransportRequestDomainError(
        `Cannot cancel transport request in status ${this.props.status}`,
      );
    }

    this.props.status = 'CANCELLED';
    this.props.cancelledBy = actorId;
    this.props.cancelledAt = now;
    this.props.cancellationReason = reason?.trim() || undefined;
    this.props.updatedAt = now;
  }
}
