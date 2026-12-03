import { randomUUID } from 'node:crypto';
import {
  type RouteCoordinate,
  type RoutePlanStatus,
  PlanningDomainError,
} from './planning.types';

export interface RoutePlanProps {
  id: string;
  tenantId: string;
  tripId: string;
  provider: string;
  providerRouteRef?: string;
  generatedAt: Date;
  distanceMeters?: number;
  durationSeconds?: number;
  geometry?: RouteCoordinate[];
  inputSnapshotId?: string;
  metadata: Record<string, unknown>;
  status: RoutePlanStatus;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreateRoutePlanProps {
  id?: string;
  tenantId: string;
  tripId: string;
  provider?: string;
  providerRouteRef?: string;
  distanceMeters?: number;
  durationSeconds?: number;
  geometry?: RouteCoordinate[];
  inputSnapshotId?: string;
  metadata?: Record<string, unknown>;
  now?: Date;
}

export class RoutePlan {
  private constructor(private props: RoutePlanProps) {}

  static create(props: CreateRoutePlanProps): RoutePlan {
    if (!props.tenantId || !props.tripId) {
      throw new PlanningDomainError('tenantId and tripId are required');
    }
    if (props.distanceMeters !== undefined && props.distanceMeters < 0) {
      throw new PlanningDomainError('distanceMeters cannot be negative');
    }
    if (props.durationSeconds !== undefined && props.durationSeconds < 0) {
      throw new PlanningDomainError('durationSeconds cannot be negative');
    }
    if (props.geometry !== undefined) {
      if (!Array.isArray(props.geometry) || props.geometry.length < 2) {
        throw new PlanningDomainError('Route geometry LineString requires at least 2 points');
      }
      for (const pt of props.geometry) {
        if (
          pt.latitude < -90 ||
          pt.latitude > 90 ||
          pt.longitude < -180 ||
          pt.longitude > 180
        ) {
          throw new PlanningDomainError('Route geometry contains invalid WGS 84 coordinates');
        }
      }
    }

    const now = props.now ?? new Date();
    return new RoutePlan({
      id: props.id ?? randomUUID(),
      tenantId: props.tenantId,
      tripId: props.tripId,
      provider: props.provider?.trim() || 'INTERNAL_DETERMINISTIC',
      providerRouteRef: props.providerRouteRef?.trim() || undefined,
      generatedAt: now,
      distanceMeters: props.distanceMeters,
      durationSeconds: props.durationSeconds,
      geometry: props.geometry ? props.geometry.map((p) => ({ ...p })) : undefined,
      inputSnapshotId: props.inputSnapshotId,
      metadata: props.metadata ? { ...props.metadata } : {},
      status: 'ACTIVE',
      createdAt: now,
      updatedAt: now,
    });
  }

  static reconstitute(props: RoutePlanProps): RoutePlan {
    return new RoutePlan(props);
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

  get provider(): string {
    return this.props.provider;
  }

  get providerRouteRef(): string | undefined {
    return this.props.providerRouteRef;
  }

  get generatedAt(): Date {
    return this.props.generatedAt;
  }

  get distanceMeters(): number | undefined {
    return this.props.distanceMeters;
  }

  get durationSeconds(): number | undefined {
    return this.props.durationSeconds;
  }

  get geometry(): RouteCoordinate[] | undefined {
    return this.props.geometry ? this.props.geometry.map((p) => ({ ...p })) : undefined;
  }

  get inputSnapshotId(): string | undefined {
    return this.props.inputSnapshotId;
  }

  get metadata(): Record<string, unknown> {
    return { ...this.props.metadata };
  }

  get status(): RoutePlanStatus {
    return this.props.status;
  }

  get createdAt(): Date {
    return this.props.createdAt;
  }

  get updatedAt(): Date {
    return this.props.updatedAt;
  }

  markSuperseded(now: Date = new Date()): void {
    if (this.props.status !== 'ACTIVE') {
      return;
    }
    this.props.status = 'SUPERSEDED';
    this.props.updatedAt = now;
  }
}
