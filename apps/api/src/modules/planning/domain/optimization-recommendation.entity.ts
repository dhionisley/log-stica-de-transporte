import { randomUUID } from 'node:crypto';
import {
  type RecommendationApplicationStatus,
  type RecommendationStatus,
  PlanningDomainError,
} from './planning.types';

export interface OptimizationRecommendationProps {
  id: string;
  tenantId: string;
  planningSnapshotId: string;
  optimizationRunId?: string;
  policyVersion?: number;
  tripId?: string;
  algorithmName: string;
  algorithmVersion: string;
  status: RecommendationStatus;
  validUntil?: Date;
  impact: Record<string, unknown>;
  proposal: Record<string, unknown>;
  dataQuality?: Record<string, unknown>;
  confidence?: number;
  explanation?: string;
  reviewedBy?: string;
  reviewedAt?: Date;
  reviewReason?: string;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

export class OptimizationRecommendation {
  private constructor(private props: OptimizationRecommendationProps) {}

  static create(props: {
    id?: string;
    tenantId: string;
    planningSnapshotId: string;
    optimizationRunId?: string;
    policyVersion?: number;
    tripId?: string;
    algorithmName: string;
    algorithmVersion: string;
    validUntil?: Date;
    impact: Record<string, unknown>;
    proposal: Record<string, unknown>;
    dataQuality?: Record<string, unknown>;
    confidence?: number;
    explanation?: string;
    now?: Date;
  }): OptimizationRecommendation {
    if (!props.tenantId || !props.planningSnapshotId) {
      throw new PlanningDomainError('tenantId and planningSnapshotId are required');
    }
    const now = props.now ?? new Date();
    return new OptimizationRecommendation({
      id: props.id ?? randomUUID(),
      tenantId: props.tenantId,
      planningSnapshotId: props.planningSnapshotId,
      optimizationRunId: props.optimizationRunId,
      policyVersion: props.policyVersion,
      tripId: props.tripId,
      algorithmName: props.algorithmName,
      algorithmVersion: props.algorithmVersion,
      status: 'GENERATED',
      validUntil: props.validUntil,
      impact: { ...props.impact },
      proposal: { ...props.proposal },
      dataQuality: props.dataQuality ? { ...props.dataQuality } : undefined,
      confidence: props.confidence,
      explanation: props.explanation,
      version: 1,
      createdAt: now,
      updatedAt: now,
    });
  }

  static reconstitute(props: OptimizationRecommendationProps): OptimizationRecommendation {
    return new OptimizationRecommendation(props);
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

  get optimizationRunId(): string | undefined {
    return this.props.optimizationRunId;
  }

  get policyVersion(): number | undefined {
    return this.props.policyVersion;
  }

  get dataQuality(): Record<string, unknown> | undefined {
    return this.props.dataQuality ? { ...this.props.dataQuality } : undefined;
  }

  get confidence(): number | undefined {
    return this.props.confidence;
  }

  get tripId(): string | undefined {
    return this.props.tripId;
  }

  get algorithmName(): string {
    return this.props.algorithmName;
  }

  get algorithmVersion(): string {
    return this.props.algorithmVersion;
  }

  get status(): RecommendationStatus {
    return this.props.status;
  }

  get validUntil(): Date | undefined {
    return this.props.validUntil;
  }

  get impact(): Record<string, unknown> {
    return { ...this.props.impact };
  }

  get proposal(): Record<string, unknown> {
    return { ...this.props.proposal };
  }

  get explanation(): string | undefined {
    return this.props.explanation;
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

  isExpired(atDate: Date = new Date()): boolean {
    if (!this.props.validUntil) {
      return false;
    }
    return atDate.getTime() > this.props.validUntil.getTime();
  }

  startReview(reviewerId?: string, now: Date = new Date()): void {
    if (this.props.status !== 'GENERATED') {
      throw new PlanningDomainError(
        `Cannot start review for recommendation in status ${this.props.status}`,
      );
    }
    if (this.isExpired(now)) {
      this.props.status = 'EXPIRED';
      this.props.updatedAt = now;
      throw new PlanningDomainError('Recommendation has expired');
    }
    this.props.status = 'UNDER_REVIEW';
    this.props.reviewedBy = reviewerId;
    this.props.reviewedAt = now;
    this.props.updatedAt = now;
  }

  approve(reviewerId?: string, reviewReason?: string, now: Date = new Date()): void {
    if (this.props.status !== 'GENERATED' && this.props.status !== 'UNDER_REVIEW') {
      throw new PlanningDomainError(
        `Cannot approve recommendation in status ${this.props.status}`,
      );
    }
    this.props.status = 'APPROVED';
    this.props.reviewedBy = reviewerId;
    this.props.reviewedAt = now;
    this.props.reviewReason = reviewReason?.trim() || undefined;
    this.props.updatedAt = now;
  }

  reject(reviewerId: string | undefined, reason: string, now: Date = new Date()): void {
    if (this.props.status !== 'GENERATED' && this.props.status !== 'UNDER_REVIEW') {
      throw new PlanningDomainError(
        `Cannot reject recommendation in status ${this.props.status}`,
      );
    }
    const trimmed = reason?.trim();
    if (!trimmed || trimmed.length === 0) {
      throw new PlanningDomainError('Rejection reason is required');
    }
    this.props.status = 'REJECTED';
    this.props.reviewedBy = reviewerId;
    this.props.reviewedAt = now;
    this.props.reviewReason = trimmed;
    this.props.updatedAt = now;
  }

  markApplied(now: Date = new Date()): void {
    if (this.props.status !== 'APPROVED') {
      throw new PlanningDomainError(
        `Cannot mark recommendation applied from status ${this.props.status}`,
      );
    }
    this.props.status = 'APPLIED';
    this.props.updatedAt = now;
  }

  markStale(reason?: string, now: Date = new Date()): void {
    if (this.props.status === 'APPLIED' || this.props.status === 'REJECTED') {
      throw new PlanningDomainError(
        `Cannot mark recommendation stale from status ${this.props.status}`,
      );
    }
    this.props.status = 'STALE';
    this.props.reviewReason = reason?.trim() || this.props.reviewReason;
    this.props.updatedAt = now;
  }

  markFailedApplication(reason: string, now: Date = new Date()): void {
    this.props.status = 'FAILED_APPLICATION';
    this.props.reviewReason = reason.trim();
    this.props.updatedAt = now;
  }
}

export interface RecommendationApplicationRecord {
  id: string;
  tenantId: string;
  recommendationId: string;
  targetTripId?: string;
  status: RecommendationApplicationStatus;
  attemptedAt: Date;
  appliedBy?: string;
  failureReason?: string;
}
