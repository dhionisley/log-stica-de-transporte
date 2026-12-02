import { randomUUID } from 'node:crypto';
import {
  type AcceptanceDecision,
  type AcceptanceSource,
  WorkServiceDomainError,
} from './work-service.types';

export interface ServiceAcceptanceProps {
  id: string;
  tenantId: string;
  workServiceId: string;
  decision: AcceptanceDecision;
  reason?: string;
  actorId?: string;
  occurredAt: Date;
  source: AcceptanceSource;
}

export interface CreateServiceAcceptanceProps {
  id?: string;
  tenantId: string;
  workServiceId: string;
  decision: AcceptanceDecision;
  reason?: string;
  actorId?: string;
  source?: AcceptanceSource;
}

export class ServiceAcceptance {
  private constructor(private props: ServiceAcceptanceProps) {}

  static create(props: CreateServiceAcceptanceProps): ServiceAcceptance {
    if (!props.tenantId || props.tenantId.trim().length === 0) {
      throw new WorkServiceDomainError('tenantId is required');
    }
    if (!props.workServiceId || props.workServiceId.trim().length === 0) {
      throw new WorkServiceDomainError('workServiceId is required');
    }
    if (!props.decision || !['ACCEPT', 'REFUSE'].includes(props.decision)) {
      throw new WorkServiceDomainError('Invalid acceptance decision');
    }
    if (props.decision === 'REFUSE' && (!props.reason || props.reason.trim().length === 0)) {
      throw new WorkServiceDomainError('Reason is required when refusing a work service');
    }

    return new ServiceAcceptance({
      id: props.id ?? randomUUID(),
      tenantId: props.tenantId,
      workServiceId: props.workServiceId,
      decision: props.decision,
      reason: props.reason?.trim() || undefined,
      actorId: props.actorId,
      occurredAt: new Date(),
      source: props.source ?? 'MOBILE_APP',
    });
  }

  static reconstitute(props: ServiceAcceptanceProps): ServiceAcceptance {
    return new ServiceAcceptance(props);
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

  get decision(): AcceptanceDecision {
    return this.props.decision;
  }

  get reason(): string | undefined {
    return this.props.reason;
  }

  get actorId(): string | undefined {
    return this.props.actorId;
  }

  get occurredAt(): Date {
    return this.props.occurredAt;
  }

  get source(): AcceptanceSource {
    return this.props.source;
  }

  toJSON(): ServiceAcceptanceProps {
    return { ...this.props };
  }
}
