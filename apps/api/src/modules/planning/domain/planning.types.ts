export type RoutePlanStatus = 'ACTIVE' | 'SUPERSEDED' | 'ARCHIVED';

export type RecommendationStatus =
  | 'GENERATED'
  | 'UNDER_REVIEW'
  | 'APPROVED'
  | 'REJECTED'
  | 'EXPIRED'
  | 'STALE'
  | 'APPLIED'
  | 'FAILED_APPLICATION';

export type RecommendationApplicationStatus = 'SUCCEEDED' | 'FAILED' | 'STALE';

export interface RouteCoordinate {
  latitude: number;
  longitude: number;
}

export interface ResourceAssignmentProposal {
  action: 'ASSIGN_RESOURCES';
  tripId: string;
  expectedTripVersion: number;
  driverId: string;
  vehicleId: string;
  vehicleCapacity: number;
  requiredCapacity: number;
}

export interface RecommendationImpact {
  spareSeats: number;
  utilizationRatio: number;
  estimatedDistanceMeters?: number;
  feasible: boolean;
}

export class PlanningDomainError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PlanningDomainError';
  }
}

export class StaleRecommendationError extends Error {
  public readonly code = 'RECOMMENDATION_STALE';

  constructor(
    public readonly recommendationId: string,
    public readonly reason: string,
  ) {
    super(`Recommendation ${recommendationId} is stale: ${reason}`);
    this.name = 'StaleRecommendationError';
  }
}
