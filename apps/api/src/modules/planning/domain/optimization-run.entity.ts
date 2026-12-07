import { randomUUID } from 'node:crypto';

export type OptimizationMode = 'BATCH' | 'INCREMENTAL' | 'REPLANNING' | 'CONTINGENCY';

export type OptimizationRunStatus =
  | 'FEASIBLE'
  | 'INFEASIBLE'
  | 'INFEASIBLE_WITHOUT_OVERRIDE'
  | 'TIMEOUT_PARTIAL';

export interface OptimizationDataQuality {
  routeMatrixFresh: boolean;
  routeMatrixProvider: string;
  trafficContext: string;
  unknownTraffic: boolean;
  missingEndTimeCount: number;
  uncertainPassengerCount: number;
  degradationReasons: string[];
}

export interface OptimizationRunProps {
  id: string;
  tenantId: string;
  planningSnapshotId: string;
  policyId?: string;
  policyVersion: number;
  mode: OptimizationMode;
  algorithmName: string;
  algorithmVersion: string;
  seed: number;
  travelTimeMatrixId?: string;
  maxRuntimeMs: number;
  solveDurationMs: number;
  status: OptimizationRunStatus;
  infeasibilityReasons: string[];
  dataQuality: OptimizationDataQuality;
  summary: Record<string, unknown>;
  createdBy?: string;
  createdAt: Date;
}

export interface CreateOptimizationRunInput {
  tenantId: string;
  planningSnapshotId: string;
  policyId?: string;
  policyVersion: number;
  mode: OptimizationMode;
  algorithmName: string;
  algorithmVersion: string;
  seed?: number;
  travelTimeMatrixId?: string;
  maxRuntimeMs: number;
  solveDurationMs: number;
  status: OptimizationRunStatus;
  infeasibilityReasons?: string[];
  dataQuality: OptimizationDataQuality;
  summary?: Record<string, unknown>;
  createdBy?: string;
  now?: Date;
}

export class OptimizationRun {
  private constructor(private readonly props: OptimizationRunProps) {}

  static create(input: CreateOptimizationRunInput): OptimizationRun {
    const now = input.now ?? new Date();
    if (input.maxRuntimeMs < 100) {
      throw new Error('maxRuntimeMs must be >= 100');
    }
    if (input.solveDurationMs < 0) {
      throw new Error('solveDurationMs must be >= 0');
    }
    return new OptimizationRun({
      id: randomUUID(),
      tenantId: input.tenantId,
      planningSnapshotId: input.planningSnapshotId,
      policyId: input.policyId,
      policyVersion: input.policyVersion,
      mode: input.mode,
      algorithmName: input.algorithmName,
      algorithmVersion: input.algorithmVersion,
      seed: input.seed ?? 42,
      travelTimeMatrixId: input.travelTimeMatrixId,
      maxRuntimeMs: input.maxRuntimeMs,
      solveDurationMs: input.solveDurationMs,
      status: input.status,
      infeasibilityReasons: [...(input.infeasibilityReasons ?? [])],
      dataQuality: {
        ...input.dataQuality,
        degradationReasons: [...input.dataQuality.degradationReasons],
      },
      summary: { ...(input.summary ?? {}) },
      createdBy: input.createdBy,
      createdAt: now,
    });
  }

  static reconstitute(props: OptimizationRunProps): OptimizationRun {
    return new OptimizationRun({
      ...props,
      infeasibilityReasons: [...props.infeasibilityReasons],
      dataQuality: {
        ...props.dataQuality,
        degradationReasons: [...(props.dataQuality.degradationReasons ?? [])],
      },
      summary: { ...props.summary },
    });
  }

  get id(): string {
    return this.props.id;
  }
  get tenantId(): string {
    return this.props.tenantId;
  }
  get planningSnapshotId(): string {
    return this.props.planningSnapshotId;
  }
  get policyId(): string | undefined {
    return this.props.policyId;
  }
  get policyVersion(): number {
    return this.props.policyVersion;
  }
  get mode(): OptimizationMode {
    return this.props.mode;
  }
  get algorithmName(): string {
    return this.props.algorithmName;
  }
  get algorithmVersion(): string {
    return this.props.algorithmVersion;
  }
  get seed(): number {
    return this.props.seed;
  }
  get travelTimeMatrixId(): string | undefined {
    return this.props.travelTimeMatrixId;
  }
  get maxRuntimeMs(): number {
    return this.props.maxRuntimeMs;
  }
  get solveDurationMs(): number {
    return this.props.solveDurationMs;
  }
  get status(): OptimizationRunStatus {
    return this.props.status;
  }
  get infeasibilityReasons(): string[] {
    return [...this.props.infeasibilityReasons];
  }
  get dataQuality(): OptimizationDataQuality {
    return {
      ...this.props.dataQuality,
      degradationReasons: [...this.props.dataQuality.degradationReasons],
    };
  }
  get summary(): Record<string, unknown> {
    return { ...this.props.summary };
  }
  get createdBy(): string | undefined {
    return this.props.createdBy;
  }
  get createdAt(): Date {
    return this.props.createdAt;
  }
}
