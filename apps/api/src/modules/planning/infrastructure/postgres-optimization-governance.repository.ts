import { Inject, Injectable } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { POSTGRES_POOL } from '../../../common/database/database.module';
import type { IOptimizationGovernanceRepository } from '../domain/optimization-governance.repository';
import {
  OptimizationPolicy,
  type LexicographicPriorityKey,
  type ObjectiveWeights,
  type StabilityPenalties,
} from '../domain/optimization-policy.entity';
import {
  TravelTimeMatrix,
  type TravelTimeMatrixEntry,
} from '../domain/travel-time-matrix.entity';
import {
  OptimizationRun,
  type OptimizationDataQuality,
  type OptimizationMode,
  type OptimizationRunStatus,
} from '../domain/optimization-run.entity';

interface PolicyRow {
  id: string;
  tenant_id: string;
  policy_name: string;
  policy_version: number;
  is_active: boolean;
  weights: ObjectiveWeights;
  lexicographic_priorities: LexicographicPriorityKey[];
  stability_penalties: StabilityPenalties;
  default_time_budget_ms: number;
  description: string | null;
  created_by: string | null;
  created_at: Date;
  updated_at: Date;
}

interface MatrixRow {
  id: string;
  tenant_id: string;
  origin_dest_hash: string;
  provider: string;
  traffic_context: string;
  point_count: number;
  entries: TravelTimeMatrixEntry[];
  generated_at: Date;
  expires_at: Date;
  created_at: Date;
}

interface RunRow {
  id: string;
  tenant_id: string;
  planning_snapshot_id: string;
  policy_id: string | null;
  policy_version: number;
  mode: OptimizationMode;
  algorithm_name: string;
  algorithm_version: string;
  seed: number;
  travel_time_matrix_id: string | null;
  max_runtime_ms: number;
  solve_duration_ms: number;
  status: OptimizationRunStatus;
  infeasibility_reasons: string[];
  data_quality: OptimizationDataQuality;
  summary: Record<string, unknown>;
  created_by: string | null;
  created_at: Date;
}

@Injectable()
export class PostgresOptimizationGovernanceRepository
  implements IOptimizationGovernanceRepository
{
  constructor(@Inject(POSTGRES_POOL) private readonly pool: Pool) {}

  private exec(client?: PoolClient): Pool | PoolClient {
    return client ?? this.pool;
  }

  private mapPolicy(row: PolicyRow): OptimizationPolicy {
    return OptimizationPolicy.reconstitute({
      id: row.id,
      tenantId: row.tenant_id,
      policyName: row.policy_name,
      policyVersion: Number(row.policy_version),
      isActive: Boolean(row.is_active),
      weights: row.weights,
      lexicographicPriorities: row.lexicographic_priorities,
      stabilityPenalties: row.stability_penalties,
      defaultTimeBudgetMs: Number(row.default_time_budget_ms),
      description: row.description ?? undefined,
      createdBy: row.created_by ?? undefined,
      createdAt: new Date(row.created_at),
      updatedAt: new Date(row.updated_at),
    });
  }

  private mapMatrix(row: MatrixRow): TravelTimeMatrix {
    return TravelTimeMatrix.reconstitute({
      id: row.id,
      tenantId: row.tenant_id,
      originDestHash: row.origin_dest_hash,
      provider: row.provider,
      trafficContext: row.traffic_context,
      pointCount: Number(row.point_count),
      entries: Array.isArray(row.entries) ? row.entries : [],
      generatedAt: new Date(row.generated_at),
      expiresAt: new Date(row.expires_at),
      createdAt: new Date(row.created_at),
    });
  }

  private mapRun(row: RunRow): OptimizationRun {
    return OptimizationRun.reconstitute({
      id: row.id,
      tenantId: row.tenant_id,
      planningSnapshotId: row.planning_snapshot_id,
      policyId: row.policy_id ?? undefined,
      policyVersion: Number(row.policy_version),
      mode: row.mode,
      algorithmName: row.algorithm_name,
      algorithmVersion: row.algorithm_version,
      seed: Number(row.seed),
      travelTimeMatrixId: row.travel_time_matrix_id ?? undefined,
      maxRuntimeMs: Number(row.max_runtime_ms),
      solveDurationMs: Number(row.solve_duration_ms),
      status: row.status,
      infeasibilityReasons: Array.isArray(row.infeasibility_reasons)
        ? row.infeasibility_reasons
        : [],
      dataQuality: row.data_quality,
      summary: row.summary ?? {},
      createdBy: row.created_by ?? undefined,
      createdAt: new Date(row.created_at),
    });
  }

  async savePolicy(policy: OptimizationPolicy, client?: PoolClient): Promise<void> {
    await this.exec(client).query(
      `INSERT INTO transport.optimization_policies (
         id, tenant_id, policy_name, policy_version, is_active,
         weights, lexicographic_priorities, stability_penalties,
         default_time_budget_ms, description, created_by, created_at, updated_at
       ) VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,$8::jsonb,$9,$10,$11,$12,$13)
       ON CONFLICT (id) DO UPDATE SET
         is_active = EXCLUDED.is_active,
         updated_at = EXCLUDED.updated_at`,
      [
        policy.id,
        policy.tenantId,
        policy.policyName,
        policy.policyVersion,
        policy.isActive,
        JSON.stringify(policy.weights),
        JSON.stringify(policy.lexicographicPriorities),
        JSON.stringify(policy.stabilityPenalties),
        policy.defaultTimeBudgetMs,
        policy.description ?? null,
        policy.createdBy ?? null,
        policy.createdAt,
        policy.updatedAt,
      ],
    );
  }

  async findPolicyById(id: string, client?: PoolClient): Promise<OptimizationPolicy | null> {
    const res = await this.exec(client).query<PolicyRow>(
      `SELECT * FROM transport.optimization_policies WHERE id = $1`,
      [id],
    );
    return res.rows[0] ? this.mapPolicy(res.rows[0]) : null;
  }

  async findActivePolicy(
    policyName: string,
    client?: PoolClient,
  ): Promise<OptimizationPolicy | null> {
    const res = await this.exec(client).query<PolicyRow>(
      `SELECT * FROM transport.optimization_policies
       WHERE policy_name = $1 AND is_active = true
       ORDER BY policy_version DESC
       LIMIT 1`,
      [policyName],
    );
    return res.rows[0] ? this.mapPolicy(res.rows[0]) : null;
  }

  async getNextPolicyVersion(policyName: string, client?: PoolClient): Promise<number> {
    const res = await this.exec(client).query<{ max_version: string | null }>(
      `SELECT MAX(policy_version)::text AS max_version
       FROM transport.optimization_policies
       WHERE policy_name = $1`,
      [policyName],
    );
    const maxVersion = res.rows[0]?.max_version ? Number(res.rows[0].max_version) : 0;
    return maxVersion + 1;
  }

  async deactivateActivePolicies(
    policyName: string,
    now: Date,
    client?: PoolClient,
  ): Promise<void> {
    await this.exec(client).query(
      `UPDATE transport.optimization_policies
       SET is_active = false, updated_at = $2
       WHERE policy_name = $1 AND is_active = true`,
      [policyName, now],
    );
  }

  async listPolicies(policyName?: string, client?: PoolClient): Promise<OptimizationPolicy[]> {
    const params: unknown[] = [];
    let where = '';
    if (policyName) {
      params.push(policyName);
      where = 'WHERE policy_name = $1';
    }
    const res = await this.exec(client).query<PolicyRow>(
      `SELECT * FROM transport.optimization_policies ${where}
       ORDER BY policy_name ASC, policy_version DESC`,
      params,
    );
    return res.rows.map((r) => this.mapPolicy(r));
  }

  async saveTravelTimeMatrix(matrix: TravelTimeMatrix, client?: PoolClient): Promise<void> {
    await this.exec(client).query(
      `INSERT INTO transport.travel_time_matrices (
         id, tenant_id, origin_dest_hash, provider, traffic_context,
         point_count, entries, generated_at, expires_at, created_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10)`,
      [
        matrix.id,
        matrix.tenantId,
        matrix.originDestHash,
        matrix.provider,
        matrix.trafficContext,
        matrix.pointCount,
        JSON.stringify(matrix.entries),
        matrix.generatedAt,
        matrix.expiresAt,
        matrix.createdAt,
      ],
    );
  }

  async findLatestTravelTimeMatrixByHash(
    originDestHash: string,
    client?: PoolClient,
  ): Promise<TravelTimeMatrix | null> {
    const res = await this.exec(client).query<MatrixRow>(
      `SELECT * FROM transport.travel_time_matrices
       WHERE origin_dest_hash = $1
       ORDER BY generated_at DESC
       LIMIT 1`,
      [originDestHash],
    );
    return res.rows[0] ? this.mapMatrix(res.rows[0]) : null;
  }

  async findTravelTimeMatrixById(
    id: string,
    client?: PoolClient,
  ): Promise<TravelTimeMatrix | null> {
    const res = await this.exec(client).query<MatrixRow>(
      `SELECT * FROM transport.travel_time_matrices WHERE id = $1`,
      [id],
    );
    return res.rows[0] ? this.mapMatrix(res.rows[0]) : null;
  }

  async saveOptimizationRun(run: OptimizationRun, client?: PoolClient): Promise<void> {
    await this.exec(client).query(
      `INSERT INTO transport.optimization_runs (
         id, tenant_id, planning_snapshot_id, policy_id, policy_version,
         mode, algorithm_name, algorithm_version, seed, travel_time_matrix_id,
         max_runtime_ms, solve_duration_ms, status, infeasibility_reasons,
         data_quality, summary, created_by, created_at
       ) VALUES (
         $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb,$15::jsonb,$16::jsonb,$17,$18
       )`,
      [
        run.id,
        run.tenantId,
        run.planningSnapshotId,
        run.policyId ?? null,
        run.policyVersion,
        run.mode,
        run.algorithmName,
        run.algorithmVersion,
        run.seed,
        run.travelTimeMatrixId ?? null,
        run.maxRuntimeMs,
        run.solveDurationMs,
        run.status,
        JSON.stringify(run.infeasibilityReasons),
        JSON.stringify(run.dataQuality),
        JSON.stringify(run.summary),
        run.createdBy ?? null,
        run.createdAt,
      ],
    );
  }

  async findOptimizationRunById(
    id: string,
    client?: PoolClient,
  ): Promise<OptimizationRun | null> {
    const res = await this.exec(client).query<RunRow>(
      `SELECT * FROM transport.optimization_runs WHERE id = $1`,
      [id],
    );
    return res.rows[0] ? this.mapRun(res.rows[0]) : null;
  }

  async listOptimizationRuns(
    filter?: { snapshotId?: string; mode?: string; limit?: number },
    client?: PoolClient,
  ): Promise<OptimizationRun[]> {
    const conditions: string[] = [];
    const params: unknown[] = [];

    if (filter?.snapshotId) {
      params.push(filter.snapshotId);
      conditions.push(`planning_snapshot_id = $${params.length}`);
    }
    if (filter?.mode) {
      params.push(filter.mode);
      conditions.push(`mode = $${params.length}`);
    }

    const limit = Math.min(Math.max(filter?.limit ?? 50, 1), 100);
    params.push(limit);

    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const res = await this.exec(client).query<RunRow>(
      `SELECT * FROM transport.optimization_runs ${where}
       ORDER BY created_at DESC
       LIMIT $${params.length}`,
      params,
    );
    return res.rows.map((r) => this.mapRun(r));
  }
}
