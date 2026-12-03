import { createHash, randomUUID } from 'node:crypto';
import { PlanningDomainError } from './planning.types';

export interface PlanningSnapshotProps {
  id: string;
  tenantId: string;
  inputHash: string;
  inputPayload: Record<string, unknown>;
  createdBy?: string;
  createdAt: Date;
}

export class PlanningSnapshot {
  private constructor(private readonly props: PlanningSnapshotProps) {}

  static create(props: {
    id?: string;
    tenantId: string;
    inputPayload: Record<string, unknown>;
    createdBy?: string;
    now?: Date;
  }): PlanningSnapshot {
    if (!props.tenantId || props.tenantId.trim().length === 0) {
      throw new PlanningDomainError('tenantId is required');
    }

    const serialized = JSON.stringify(props.inputPayload);
    const inputHash = createHash('sha256').update(serialized).digest('hex');

    return new PlanningSnapshot({
      id: props.id ?? randomUUID(),
      tenantId: props.tenantId,
      inputHash,
      inputPayload: JSON.parse(serialized),
      createdBy: props.createdBy,
      createdAt: props.now ?? new Date(),
    });
  }

  static reconstitute(props: PlanningSnapshotProps): PlanningSnapshot {
    return new PlanningSnapshot(props);
  }

  get id(): string {
    return this.props.id;
  }

  get tenantId(): string {
    return this.props.tenantId;
  }

  get inputHash(): string {
    return this.props.inputHash;
  }

  get inputPayload(): Record<string, unknown> {
    return { ...this.props.inputPayload };
  }

  get createdBy(): string | undefined {
    return this.props.createdBy;
  }

  get createdAt(): Date {
    return this.props.createdAt;
  }
}
