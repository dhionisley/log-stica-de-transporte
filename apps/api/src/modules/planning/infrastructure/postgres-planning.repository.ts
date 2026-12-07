import { Inject, Injectable } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { POSTGRES_POOL } from '../../../common/database/database.module';
import { RoutePlan, type RoutePlanProps } from '../domain/route-plan.entity';
import { PlanningSnapshot } from '../domain/planning-snapshot.entity';
import {
  OptimizationRecommendation,
  type OptimizationRecommendationProps,
  type RecommendationApplicationRecord,
} from '../domain/optimization-recommendation.entity';
import type {
  IPlanningRepository,
  ListRecommendationsFilter,
} from '../domain/planning.repository';
import {
  type RecommendationApplicationStatus,
  type RecommendationStatus,
  type RouteCoordinate,
  type RoutePlanStatus,
  PlanningDomainError,
} from '../domain/planning.types';

interface SnapshotRow {
  id: string;
  tenant_id: string;
  input_hash: string;
  input_payload: Record<string, unknown> | string;
  created_by: string | null;
  created_at: Date;
}

interface RoutePlanRow {
  id: string;
  tenant_id: string;
  trip_id: string;
  provider: string;
  provider_route_ref: string | null;
  generated_at: Date;
  distance_meters: number | null;
  duration_seconds: number | null;
  geometry_geojson: string | null;
  input_snapshot_id: string | null;
  metadata: Record<string, unknown> | string;
  status: RoutePlanStatus;
  created_at: Date;
  updated_at: Date;
}

interface RecommendationRow {
  id: string;
  tenant_id: string;
  planning_snapshot_id: string;
  optimization_run_id: string | null;
  policy_version: number | null;
  trip_id: string | null;
  algorithm_name: string;
  algorithm_version: string;
  status: RecommendationStatus;
  valid_until: Date | null;
  impact: Record<string, unknown> | string;
  proposal: Record<string, unknown> | string;
  data_quality: Record<string, unknown> | string | null;
  confidence: string | number | null;
  explanation: string | null;
  reviewed_by: string | null;
  reviewed_at: Date | null;
  review_reason: string | null;
  version: string | number;
  created_at: Date;
  updated_at: Date;
}

interface RecommendationApplicationRow {
  id: string;
  tenant_id: string;
  recommendation_id: string;
  target_trip_id: string | null;
  status: RecommendationApplicationStatus;
  attempted_at: Date;
  applied_by: string | null;
  failure_reason: string | null;
}

@Injectable()
export class PostgresPlanningRepository implements IPlanningRepository {
  constructor(
    @Inject(POSTGRES_POOL)
    private readonly pool: Pool,
  ) {}

  private getRunner(client?: PoolClient): Pool | PoolClient {
    return client ?? this.pool;
  }

  async saveSnapshot(snapshot: PlanningSnapshot, client?: PoolClient): Promise<void> {
    const runner = this.getRunner(client);
    await runner.query(
      `INSERT INTO transport.planning_snapshots (
         id, tenant_id, input_hash, input_payload, created_by, created_at
       ) VALUES ($1, $2, $3, $4::jsonb, $5, $6)`,
      [
        snapshot.id,
        snapshot.tenantId,
        snapshot.inputHash,
        JSON.stringify(snapshot.inputPayload),
        snapshot.createdBy ?? null,
        snapshot.createdAt,
      ],
    );
  }

  async findSnapshotById(id: string, client?: PoolClient): Promise<PlanningSnapshot | null> {
    const runner = this.getRunner(client);
    const res = await runner.query<SnapshotRow>(
      `SELECT id, tenant_id, input_hash, input_payload, created_by, created_at
       FROM transport.planning_snapshots
       WHERE id = $1`,
      [id],
    );

    if (res.rows.length === 0) return null;
    const row = res.rows[0];
    return PlanningSnapshot.reconstitute({
      id: row.id,
      tenantId: row.tenant_id,
      inputHash: row.input_hash,
      inputPayload:
        typeof row.input_payload === 'string'
          ? JSON.parse(row.input_payload)
          : (row.input_payload ?? {}),
      createdBy: row.created_by ?? undefined,
      createdAt: new Date(row.created_at),
    });
  }

  async saveRoutePlan(routePlan: RoutePlan, client?: PoolClient): Promise<void> {
    const runner = this.getRunner(client);
    const existing = await runner.query<{ id: string }>(
      `SELECT id FROM transport.route_plans WHERE id = $1`,
      [routePlan.id],
    );

    const lineStringGeoJson = routePlan.geometry
      ? JSON.stringify({
          type: 'LineString',
          coordinates: routePlan.geometry.map((pt) => [pt.longitude, pt.latitude]),
        })
      : null;

    if (existing.rows.length === 0) {
      await runner.query(
        `INSERT INTO transport.route_plans (
           id, tenant_id, trip_id, provider, provider_route_ref, generated_at,
           distance_meters, duration_seconds, geometry, input_snapshot_id,
           metadata, status, created_at, updated_at
         ) VALUES (
           $1, $2, $3, $4, $5, $6,
           $7, $8,
           CASE WHEN $9::text IS NOT NULL THEN ST_SetSRID(ST_GeomFromGeoJSON($9), 4326) ELSE NULL END,
           $10, $11::jsonb, $12, $13, $14
         )`,
        [
          routePlan.id,
          routePlan.tenantId,
          routePlan.tripId,
          routePlan.provider,
          routePlan.providerRouteRef ?? null,
          routePlan.generatedAt,
          routePlan.distanceMeters ?? null,
          routePlan.durationSeconds ?? null,
          lineStringGeoJson,
          routePlan.inputSnapshotId ?? null,
          JSON.stringify(routePlan.metadata),
          routePlan.status,
          routePlan.createdAt,
          routePlan.updatedAt,
        ],
      );
    } else {
      await runner.query(
        `UPDATE transport.route_plans SET
           status = $1,
           updated_at = $2
         WHERE id = $3 AND tenant_id = $4`,
        [routePlan.status, routePlan.updatedAt, routePlan.id, routePlan.tenantId],
      );
    }
  }

  async findActiveRoutePlan(tripId: string, client?: PoolClient): Promise<RoutePlan | null> {
    const runner = this.getRunner(client);
    const res = await runner.query<RoutePlanRow>(
      `SELECT id, tenant_id, trip_id, provider, provider_route_ref, generated_at,
              distance_meters, duration_seconds,
              ST_AsGeoJSON(geometry) AS geometry_geojson,
              input_snapshot_id, metadata, status, created_at, updated_at
       FROM transport.route_plans
       WHERE trip_id = $1 AND status = 'ACTIVE'
       ORDER BY generated_at DESC
       LIMIT 1`,
      [tripId],
    );

    if (res.rows.length === 0) return null;
    return this.mapToRoutePlan(res.rows[0]);
  }

  async listRoutePlans(tripId: string, client?: PoolClient): Promise<RoutePlan[]> {
    const runner = this.getRunner(client);
    const res = await runner.query<RoutePlanRow>(
      `SELECT id, tenant_id, trip_id, provider, provider_route_ref, generated_at,
              distance_meters, duration_seconds,
              ST_AsGeoJSON(geometry) AS geometry_geojson,
              input_snapshot_id, metadata, status, created_at, updated_at
       FROM transport.route_plans
       WHERE trip_id = $1
       ORDER BY generated_at ASC`,
      [tripId],
    );

    return res.rows.map((r) => this.mapToRoutePlan(r));
  }

  async updateTripRoutePlanId(
    tripId: string,
    routePlanId: string,
    client?: PoolClient,
  ): Promise<void> {
    const runner = this.getRunner(client);
    await runner.query(
      `UPDATE transport.trips SET route_plan_id = $1, updated_at = now() WHERE id = $2`,
      [routePlanId, tripId],
    );
  }

  async saveRecommendation(
    rec: OptimizationRecommendation,
    client?: PoolClient,
  ): Promise<void> {
    const runner = this.getRunner(client);
    const existing = await runner.query<{ version: string | number }>(
      `SELECT version FROM transport.optimization_recommendations WHERE id = $1`,
      [rec.id],
    );

    if (existing.rows.length === 0) {
      await runner.query(
        `INSERT INTO transport.optimization_recommendations (
           id, tenant_id, planning_snapshot_id, optimization_run_id, policy_version,
           trip_id, algorithm_name, algorithm_version,
           status, valid_until, impact, proposal, data_quality, confidence, explanation,
           reviewed_by, reviewed_at, review_reason, version, created_at, updated_at
         ) VALUES (
           $1, $2, $3, $4, $5,
           $6, $7, $8,
           $9, $10, $11::jsonb, $12::jsonb, $13::jsonb, $14, $15,
           $16, $17, $18, $19, $20, $21
         )`,
        [
          rec.id,
          rec.tenantId,
          rec.planningSnapshotId,
          rec.optimizationRunId ?? null,
          rec.policyVersion ?? null,
          rec.tripId ?? null,
          rec.algorithmName,
          rec.algorithmVersion,
          rec.status,
          rec.validUntil ?? null,
          JSON.stringify(rec.impact),
          JSON.stringify(rec.proposal),
          JSON.stringify(rec.dataQuality ?? {}),
          rec.confidence ?? null,
          rec.explanation ?? null,
          rec.reviewedBy ?? null,
          rec.reviewedAt ?? null,
          rec.reviewReason ?? null,
          rec.version,
          rec.createdAt,
          rec.updatedAt,
        ],
      );
    } else {
      const updateRes = await runner.query(
        `UPDATE transport.optimization_recommendations SET
           status = $1,
           reviewed_by = $2,
           reviewed_at = $3,
           review_reason = $4,
           version = version + 1,
           updated_at = $5
         WHERE id = $6 AND tenant_id = $7 AND version = $8
         RETURNING version`,
        [
          rec.status,
          rec.reviewedBy ?? null,
          rec.reviewedAt ?? null,
          rec.reviewReason ?? null,
          rec.updatedAt,
          rec.id,
          rec.tenantId,
          rec.version,
        ],
      );

      if (updateRes.rowCount === 0) {
        throw new PlanningDomainError(
          `OptimizationRecommendation optimistic lock conflict for id ${rec.id} (version ${rec.version})`,
        );
      }
    }
  }

  async findRecommendationById(
    id: string,
    client?: PoolClient,
  ): Promise<OptimizationRecommendation | null> {
    const runner = this.getRunner(client);
    const res = await runner.query<RecommendationRow>(
      `SELECT id, tenant_id, planning_snapshot_id, optimization_run_id, policy_version,
              trip_id, algorithm_name, algorithm_version,
              status, valid_until, impact, proposal, data_quality, confidence, explanation,
              reviewed_by, reviewed_at, review_reason, version, created_at, updated_at
       FROM transport.optimization_recommendations
       WHERE id = $1`,
      [id],
    );

    if (res.rows.length === 0) return null;
    return this.mapToRecommendation(res.rows[0]);
  }

  async listRecommendations(
    filter?: ListRecommendationsFilter,
    client?: PoolClient,
  ): Promise<{ items: OptimizationRecommendation[]; total: number }> {
    const runner = this.getRunner(client);
    const conditions: string[] = [];
    const values: unknown[] = [];
    let idx = 1;

    if (filter?.tripId) {
      conditions.push(`trip_id = $${idx++}`);
      values.push(filter.tripId);
    }
    if (filter?.status) {
      conditions.push(`status = $${idx++}`);
      values.push(filter.status);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const countRes = await runner.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM transport.optimization_recommendations ${whereClause}`,
      values,
    );
    const total = Number.parseInt(countRes.rows[0]?.count ?? '0', 10);

    const limit = filter?.limit ?? 50;
    const offset = filter?.offset ?? 0;

    const rowsRes = await runner.query<RecommendationRow>(
      `SELECT id, tenant_id, planning_snapshot_id, optimization_run_id, policy_version,
              trip_id, algorithm_name, algorithm_version,
              status, valid_until, impact, proposal, data_quality, confidence, explanation,
              reviewed_by, reviewed_at, review_reason, version, created_at, updated_at
       FROM transport.optimization_recommendations
       ${whereClause}
       ORDER BY created_at DESC
       LIMIT $${idx++} OFFSET $${idx++}`,
      [...values, limit, offset],
    );

    return {
      items: rowsRes.rows.map((r) => this.mapToRecommendation(r)),
      total,
    };
  }

  async saveRecommendationApplication(
    app: RecommendationApplicationRecord,
    client?: PoolClient,
  ): Promise<void> {
    const runner = this.getRunner(client);
    await runner.query(
      `INSERT INTO transport.recommendation_applications (
         id, tenant_id, recommendation_id, target_trip_id, status,
         attempted_at, applied_by, failure_reason
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        app.id,
        app.tenantId,
        app.recommendationId,
        app.targetTripId ?? null,
        app.status,
        app.attemptedAt,
        app.appliedBy ?? null,
        app.failureReason ?? null,
      ],
    );
  }

  async listRecommendationApplications(
    recommendationId: string,
    client?: PoolClient,
  ): Promise<RecommendationApplicationRecord[]> {
    const runner = this.getRunner(client);
    const res = await runner.query<RecommendationApplicationRow>(
      `SELECT id, tenant_id, recommendation_id, target_trip_id, status,
              attempted_at, applied_by, failure_reason
       FROM transport.recommendation_applications
       WHERE recommendation_id = $1
       ORDER BY attempted_at DESC`,
      [recommendationId],
    );

    return res.rows.map((r) => ({
      id: r.id,
      tenantId: r.tenant_id,
      recommendationId: r.recommendation_id,
      targetTripId: r.target_trip_id ?? undefined,
      status: r.status,
      attemptedAt: new Date(r.attempted_at),
      appliedBy: r.applied_by ?? undefined,
      failureReason: r.failure_reason ?? undefined,
    }));
  }

  private mapToRoutePlan(row: RoutePlanRow): RoutePlan {
    let geometry: RouteCoordinate[] | undefined;
    if (row.geometry_geojson) {
      try {
        const parsed = JSON.parse(row.geometry_geojson);
        if (parsed.type === 'LineString' && Array.isArray(parsed.coordinates)) {
          geometry = parsed.coordinates.map((coord: [number, number]) => ({
            latitude: coord[1],
            longitude: coord[0],
          }));
        }
      } catch {
        geometry = undefined;
      }
    }

    const props: RoutePlanProps = {
      id: row.id,
      tenantId: row.tenant_id,
      tripId: row.trip_id,
      provider: row.provider,
      providerRouteRef: row.provider_route_ref ?? undefined,
      generatedAt: new Date(row.generated_at),
      distanceMeters: row.distance_meters !== null ? Number(row.distance_meters) : undefined,
      durationSeconds: row.duration_seconds !== null ? Number(row.duration_seconds) : undefined,
      geometry,
      inputSnapshotId: row.input_snapshot_id ?? undefined,
      metadata:
        typeof row.metadata === 'string' ? JSON.parse(row.metadata) : (row.metadata ?? {}),
      status: row.status,
      createdAt: new Date(row.created_at),
      updatedAt: new Date(row.updated_at),
    };
    return RoutePlan.reconstitute(props);
  }

  private mapToRecommendation(row: RecommendationRow): OptimizationRecommendation {
    const props: OptimizationRecommendationProps = {
      id: row.id,
      tenantId: row.tenant_id,
      planningSnapshotId: row.planning_snapshot_id,
      optimizationRunId: row.optimization_run_id ?? undefined,
      policyVersion: row.policy_version !== null ? Number(row.policy_version) : undefined,
      tripId: row.trip_id ?? undefined,
      algorithmName: row.algorithm_name,
      algorithmVersion: row.algorithm_version,
      status: row.status,
      validUntil: row.valid_until ? new Date(row.valid_until) : undefined,
      impact: typeof row.impact === 'string' ? JSON.parse(row.impact) : (row.impact ?? {}),
      proposal: typeof row.proposal === 'string' ? JSON.parse(row.proposal) : (row.proposal ?? {}),
      dataQuality:
        row.data_quality !== null
          ? typeof row.data_quality === 'string'
            ? JSON.parse(row.data_quality)
            : row.data_quality
          : undefined,
      confidence: row.confidence !== null ? Number(row.confidence) : undefined,
      explanation: row.explanation ?? undefined,
      reviewedBy: row.reviewed_by ?? undefined,
      reviewedAt: row.reviewed_at ? new Date(row.reviewed_at) : undefined,
      reviewReason: row.review_reason ?? undefined,
      version: Number(row.version),
      createdAt: new Date(row.created_at),
      updatedAt: new Date(row.updated_at),
    };
    return OptimizationRecommendation.reconstitute(props);
  }
}
