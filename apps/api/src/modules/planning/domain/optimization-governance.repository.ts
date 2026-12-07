import type { PoolClient } from 'pg';
import type { OptimizationPolicy } from './optimization-policy.entity';
import type { TravelTimeMatrix } from './travel-time-matrix.entity';
import type { OptimizationRun } from './optimization-run.entity';

export interface IOptimizationGovernanceRepository {
  savePolicy(policy: OptimizationPolicy, client?: PoolClient): Promise<void>;
  findPolicyById(id: string, client?: PoolClient): Promise<OptimizationPolicy | null>;
  findActivePolicy(policyName: string, client?: PoolClient): Promise<OptimizationPolicy | null>;
  getNextPolicyVersion(policyName: string, client?: PoolClient): Promise<number>;
  deactivateActivePolicies(policyName: string, now: Date, client?: PoolClient): Promise<void>;
  listPolicies(policyName?: string, client?: PoolClient): Promise<OptimizationPolicy[]>;

  saveTravelTimeMatrix(matrix: TravelTimeMatrix, client?: PoolClient): Promise<void>;
  findLatestTravelTimeMatrixByHash(
    originDestHash: string,
    client?: PoolClient,
  ): Promise<TravelTimeMatrix | null>;
  findTravelTimeMatrixById(id: string, client?: PoolClient): Promise<TravelTimeMatrix | null>;

  saveOptimizationRun(run: OptimizationRun, client?: PoolClient): Promise<void>;
  findOptimizationRunById(id: string, client?: PoolClient): Promise<OptimizationRun | null>;
  listOptimizationRuns(
    filter?: { snapshotId?: string; mode?: string; limit?: number },
    client?: PoolClient,
  ): Promise<OptimizationRun[]>;
}

export const OPTIMIZATION_GOVERNANCE_REPOSITORY_TOKEN = Symbol(
  'IOptimizationGovernanceRepository',
);
