import type { PoolClient } from 'pg';
import type { RoutePlan } from './route-plan.entity';
import type { PlanningSnapshot } from './planning-snapshot.entity';
import type {
  OptimizationRecommendation,
  RecommendationApplicationRecord,
} from './optimization-recommendation.entity';
import type { RecommendationStatus } from './planning.types';

export interface ListRecommendationsFilter {
  tripId?: string;
  status?: RecommendationStatus;
  limit?: number;
  offset?: number;
}

export interface IPlanningRepository {
  saveSnapshot(snapshot: PlanningSnapshot, client?: PoolClient): Promise<void>;
  findSnapshotById(id: string, client?: PoolClient): Promise<PlanningSnapshot | null>;

  saveRoutePlan(routePlan: RoutePlan, client?: PoolClient): Promise<void>;
  findActiveRoutePlan(tripId: string, client?: PoolClient): Promise<RoutePlan | null>;
  listRoutePlans(tripId: string, client?: PoolClient): Promise<RoutePlan[]>;
  updateTripRoutePlanId(tripId: string, routePlanId: string, client?: PoolClient): Promise<void>;

  saveRecommendation(rec: OptimizationRecommendation, client?: PoolClient): Promise<void>;
  findRecommendationById(id: string, client?: PoolClient): Promise<OptimizationRecommendation | null>;
  listRecommendations(
    filter?: ListRecommendationsFilter,
    client?: PoolClient,
  ): Promise<{ items: OptimizationRecommendation[]; total: number }>;

  saveRecommendationApplication(
    app: RecommendationApplicationRecord,
    client?: PoolClient,
  ): Promise<void>;
  listRecommendationApplications(
    recommendationId: string,
    client?: PoolClient,
  ): Promise<RecommendationApplicationRecord[]>;
}

export const PLANNING_REPOSITORY_TOKEN = Symbol('IPlanningRepository');
