import { randomUUID } from 'node:crypto';

export interface ObjectiveWeights {
  delay: number;
  distance: number;
  vehicle: number;
  deadhead: number;
  change: number;
  futureRisk: number;
  wait: number;
  occupancyGain: number;
}

export type LexicographicPriorityKey =
  | 'FEASIBILITY_SAFETY'
  | 'SERVICE_COMMITMENTS'
  | 'SEVERE_DELAY_MINIMIZATION'
  | 'OPERATIONAL_CONTINUITY'
  | 'FLEET_EFFICIENCY'
  | 'DISTANCE_COST_OPTIMIZATION';

export interface StabilityPenalties {
  PLANNED: number;
  CONFIRMED: number;
  DISPATCHED: number;
  IN_PROGRESS: number;
}

export const DEFAULT_OBJECTIVE_WEIGHTS: ObjectiveWeights = {
  delay: 5.0,
  distance: 1.0,
  vehicle: 10.0,
  deadhead: 1.5,
  change: 4.0,
  futureRisk: 6.0,
  wait: 2.0,
  occupancyGain: 3.0,
};

export const DEFAULT_LEXICOGRAPHIC_PRIORITIES: LexicographicPriorityKey[] = [
  'FEASIBILITY_SAFETY',
  'SERVICE_COMMITMENTS',
  'SEVERE_DELAY_MINIMIZATION',
  'OPERATIONAL_CONTINUITY',
  'FLEET_EFFICIENCY',
  'DISTANCE_COST_OPTIMIZATION',
];

export const DEFAULT_STABILITY_PENALTIES: StabilityPenalties = {
  PLANNED: 0,
  CONFIRMED: 25,
  DISPATCHED: 100,
  IN_PROGRESS: 500,
};

export class OptimizationPolicyValidationError extends Error {
  public readonly code = 'INVALID_OPTIMIZATION_POLICY';

  constructor(message: string) {
    super(message);
    this.name = 'OptimizationPolicyValidationError';
  }
}

export interface OptimizationPolicyProps {
  id: string;
  tenantId: string;
  policyName: string;
  policyVersion: number;
  isActive: boolean;
  weights: ObjectiveWeights;
  lexicographicPriorities: LexicographicPriorityKey[];
  stabilityPenalties: StabilityPenalties;
  defaultTimeBudgetMs: number;
  description?: string;
  createdBy?: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreateOptimizationPolicyInput {
  tenantId: string;
  policyName?: string;
  policyVersion: number;
  isActive?: boolean;
  weights?: Partial<ObjectiveWeights>;
  lexicographicPriorities?: LexicographicPriorityKey[];
  stabilityPenalties?: Partial<StabilityPenalties>;
  defaultTimeBudgetMs?: number;
  description?: string;
  createdBy?: string;
  now?: Date;
}

const VALID_PRIORITIES = new Set<LexicographicPriorityKey>(DEFAULT_LEXICOGRAPHIC_PRIORITIES);

export class OptimizationPolicy {
  private constructor(private props: OptimizationPolicyProps) {}

  static create(input: CreateOptimizationPolicyInput): OptimizationPolicy {
    const now = input.now ?? new Date();
    const policyName = (input.policyName ?? 'DEFAULT').trim();
    if (!policyName) {
      throw new OptimizationPolicyValidationError('policyName must not be empty');
    }
    if (!Number.isInteger(input.policyVersion) || input.policyVersion < 1) {
      throw new OptimizationPolicyValidationError('policyVersion must be an integer >= 1');
    }

    const weights: ObjectiveWeights = {
      ...DEFAULT_OBJECTIVE_WEIGHTS,
      ...input.weights,
    };
    OptimizationPolicy.validateWeights(weights);

    const stabilityPenalties: StabilityPenalties = {
      ...DEFAULT_STABILITY_PENALTIES,
      ...input.stabilityPenalties,
    };
    OptimizationPolicy.validateStabilityPenalties(stabilityPenalties);

    const lexicographicPriorities =
      input.lexicographicPriorities && input.lexicographicPriorities.length > 0
        ? [...input.lexicographicPriorities]
        : [...DEFAULT_LEXICOGRAPHIC_PRIORITIES];
    OptimizationPolicy.validatePriorities(lexicographicPriorities);

    const defaultTimeBudgetMs = input.defaultTimeBudgetMs ?? 5000;
    if (
      !Number.isInteger(defaultTimeBudgetMs) ||
      defaultTimeBudgetMs < 100 ||
      defaultTimeBudgetMs > 300_000
    ) {
      throw new OptimizationPolicyValidationError(
        'defaultTimeBudgetMs must be an integer between 100 and 300000',
      );
    }

    return new OptimizationPolicy({
      id: randomUUID(),
      tenantId: input.tenantId,
      policyName,
      policyVersion: input.policyVersion,
      isActive: input.isActive ?? false,
      weights,
      lexicographicPriorities,
      stabilityPenalties,
      defaultTimeBudgetMs,
      description: input.description,
      createdBy: input.createdBy,
      createdAt: now,
      updatedAt: now,
    });
  }

  static reconstitute(props: OptimizationPolicyProps): OptimizationPolicy {
    return new OptimizationPolicy({
      ...props,
      weights: { ...props.weights },
      lexicographicPriorities: [...props.lexicographicPriorities],
      stabilityPenalties: { ...props.stabilityPenalties },
    });
  }

  private static validateWeights(weights: ObjectiveWeights): void {
    for (const [key, value] of Object.entries(weights)) {
      if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
        throw new OptimizationPolicyValidationError(
          `Objective weight "${key}" must be a finite number >= 0`,
        );
      }
    }
  }

  private static validateStabilityPenalties(penalties: StabilityPenalties): void {
    const orderedKeys: Array<keyof StabilityPenalties> = [
      'PLANNED',
      'CONFIRMED',
      'DISPATCHED',
      'IN_PROGRESS',
    ];
    for (const key of orderedKeys) {
      const value = penalties[key];
      if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
        throw new OptimizationPolicyValidationError(
          `Stability penalty "${key}" must be a finite number >= 0`,
        );
      }
    }
    if (
      penalties.PLANNED > penalties.CONFIRMED ||
      penalties.CONFIRMED > penalties.DISPATCHED ||
      penalties.DISPATCHED > penalties.IN_PROGRESS
    ) {
      throw new OptimizationPolicyValidationError(
        'Stability penalties must be monotonic: PLANNED <= CONFIRMED <= DISPATCHED <= IN_PROGRESS',
      );
    }
  }

  private static validatePriorities(priorities: LexicographicPriorityKey[]): void {
    const seen = new Set<string>();
    for (const p of priorities) {
      if (!VALID_PRIORITIES.has(p)) {
        throw new OptimizationPolicyValidationError(`Unknown lexicographic priority: ${p}`);
      }
      if (seen.has(p)) {
        throw new OptimizationPolicyValidationError(`Duplicate lexicographic priority: ${p}`);
      }
      seen.add(p);
    }
    if (priorities[0] !== 'FEASIBILITY_SAFETY') {
      throw new OptimizationPolicyValidationError(
        'FEASIBILITY_SAFETY must always be the highest lexicographic priority (OPT-02)',
      );
    }
  }

  activate(now: Date = new Date()): void {
    this.props.isActive = true;
    this.props.updatedAt = now;
  }

  deactivate(now: Date = new Date()): void {
    this.props.isActive = false;
    this.props.updatedAt = now;
  }

  getStabilityPenaltyForTripStatus(tripStatus: string): number {
    switch (tripStatus) {
      case 'DRAFT':
      case 'PLANNED':
        return this.props.stabilityPenalties.PLANNED;
      case 'CONFIRMED':
        return this.props.stabilityPenalties.CONFIRMED;
      case 'DISPATCHED':
        return this.props.stabilityPenalties.DISPATCHED;
      case 'IN_PROGRESS':
        return this.props.stabilityPenalties.IN_PROGRESS;
      default:
        return this.props.stabilityPenalties.IN_PROGRESS;
    }
  }

  get id(): string {
    return this.props.id;
  }
  get tenantId(): string {
    return this.props.tenantId;
  }
  get policyName(): string {
    return this.props.policyName;
  }
  get policyVersion(): number {
    return this.props.policyVersion;
  }
  get isActive(): boolean {
    return this.props.isActive;
  }
  get weights(): ObjectiveWeights {
    return { ...this.props.weights };
  }
  get lexicographicPriorities(): LexicographicPriorityKey[] {
    return [...this.props.lexicographicPriorities];
  }
  get stabilityPenalties(): StabilityPenalties {
    return { ...this.props.stabilityPenalties };
  }
  get defaultTimeBudgetMs(): number {
    return this.props.defaultTimeBudgetMs;
  }
  get description(): string | undefined {
    return this.props.description;
  }
  get createdBy(): string | undefined {
    return this.props.createdBy;
  }
  get createdAt(): Date {
    return this.props.createdAt;
  }
  get updatedAt(): Date {
    return this.props.updatedAt;
  }
}
