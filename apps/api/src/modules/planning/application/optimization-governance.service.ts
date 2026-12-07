import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { POSTGRES_POOL } from '../../../common/database/database.module';
import { PostgresOutboxRepository } from '../../outbox/infrastructure/postgres-outbox.repository';
import {
  OptimizationPolicy,
  type LexicographicPriorityKey,
  type ObjectiveWeights,
  type StabilityPenalties,
} from '../domain/optimization-policy.entity';
import {
  TravelTimeMatrix,
  type MatrixPoint,
  type TravelTimeMatrixEntry,
} from '../domain/travel-time-matrix.entity';
import {
  type IOptimizationGovernanceRepository,
  OPTIMIZATION_GOVERNANCE_REPOSITORY_TOKEN,
} from '../domain/optimization-governance.repository';
import {
  type IRoutingProviderPort,
  ROUTING_PROVIDER_PORT_TOKEN,
} from '../domain/routing-provider.port';
import { toIntegrationPayload } from '../domain/planning.events';

export interface CreateOptimizationPolicyDto {
  policyName?: string;
  activate?: boolean;
  weights?: Partial<ObjectiveWeights>;
  lexicographicPriorities?: LexicographicPriorityKey[];
  stabilityPenalties?: Partial<StabilityPenalties>;
  defaultTimeBudgetMs?: number;
  description?: string;
}

export interface ComputeTravelTimeMatrixDto {
  points: MatrixPoint[];
  ttlSeconds?: number;
  forceRefresh?: boolean;
}

export interface OptimizationPolicyResponseDto {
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
  createdAt: string;
  updatedAt: string;
}

export interface TravelTimeMatrixResponseDto {
  id: string;
  tenantId: string;
  originDestHash: string;
  provider: string;
  trafficContext: string;
  pointCount: number;
  entries: TravelTimeMatrixEntry[];
  generatedAt: string;
  expiresAt: string;
  isFresh: boolean;
  cacheHit: boolean;
}

export class OptimizationPolicyNotFoundError extends Error {
  constructor(id: string) {
    super(`Optimization policy not found: ${id}`);
    this.name = 'OptimizationPolicyNotFoundError';
  }
}

function toUuidOrNull(val?: string | null): string | null {
  if (!val) return null;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val)
    ? val
    : null;
}

@Injectable()
export class OptimizationGovernanceService {
  constructor(
    @Inject(POSTGRES_POOL)
    private readonly pool: Pool,
    @Inject(OPTIMIZATION_GOVERNANCE_REPOSITORY_TOKEN)
    private readonly repository: IOptimizationGovernanceRepository,
    @Inject(ROUTING_PROVIDER_PORT_TOKEN)
    private readonly routingProvider: IRoutingProviderPort,
    private readonly outboxRepository: PostgresOutboxRepository,
  ) {}

  private async withTenantTransaction<T>(
    tenantId: string,
    operation: (client: PoolClient) => Promise<T>,
  ): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId]);
      const result = await operation(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async createPolicy(
    tenantId: string,
    dto: CreateOptimizationPolicyDto,
    actorId = 'system',
  ): Promise<OptimizationPolicyResponseDto> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const policyName = (dto.policyName ?? 'DEFAULT').trim() || 'DEFAULT';
      const nextVersion = await this.repository.getNextPolicyVersion(policyName, client);
      const now = new Date();
      const shouldActivate = dto.activate ?? true;

      const policy = OptimizationPolicy.create({
        tenantId,
        policyName,
        policyVersion: nextVersion,
        isActive: shouldActivate,
        weights: dto.weights,
        lexicographicPriorities: dto.lexicographicPriorities,
        stabilityPenalties: dto.stabilityPenalties,
        defaultTimeBudgetMs: dto.defaultTimeBudgetMs,
        description: dto.description,
        createdBy: toUuidOrNull(actorId) ?? undefined,
        now,
      });

      if (shouldActivate) {
        await this.repository.deactivateActivePolicies(policyName, now, client);
      }

      await this.repository.savePolicy(policy, client);

      await this.outboxRepository.append(client, {
        eventId: randomUUID(),
        tenantId,
        aggregateType: 'OptimizationPolicy',
        aggregateId: policy.id,
        aggregateVersion: policy.policyVersion,
        schemaVersion: 1,
        occurredAt: now,
        eventType: 'OptimizationPolicyCreated',
        payload: toIntegrationPayload({
          policyId: policy.id,
          policyName: policy.policyName,
          policyVersion: policy.policyVersion,
          isActive: policy.isActive,
        }),
      });

      await client.query(
        `INSERT INTO audit.audit_records (
           tenant_id, actor_type, actor_id, action, resource_type, resource_id, after_state
         ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
        [
          tenantId,
          'USER',
          toUuidOrNull(actorId),
          'OPTIMIZATION_POLICY_CREATED',
          'OptimizationPolicy',
          policy.id,
          JSON.stringify({
            policyName: policy.policyName,
            policyVersion: policy.policyVersion,
            isActive: policy.isActive,
            weights: policy.weights,
            stabilityPenalties: policy.stabilityPenalties,
          }),
        ],
      );

      return this.toPolicyDto(policy);
    });
  }

  async activatePolicy(
    tenantId: string,
    policyId: string,
    actorId = 'system',
  ): Promise<OptimizationPolicyResponseDto> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const policy = await this.repository.findPolicyById(policyId, client);
      if (!policy) {
        throw new OptimizationPolicyNotFoundError(policyId);
      }

      const now = new Date();
      await this.repository.deactivateActivePolicies(policy.policyName, now, client);
      policy.activate(now);
      await this.repository.savePolicy(policy, client);

      await this.outboxRepository.append(client, {
        eventId: randomUUID(),
        tenantId,
        aggregateType: 'OptimizationPolicy',
        aggregateId: policy.id,
        aggregateVersion: policy.policyVersion,
        schemaVersion: 1,
        occurredAt: now,
        eventType: 'OptimizationPolicyActivated',
        payload: toIntegrationPayload({
          policyId: policy.id,
          policyName: policy.policyName,
          policyVersion: policy.policyVersion,
        }),
      });

      await client.query(
        `INSERT INTO audit.audit_records (
           tenant_id, actor_type, actor_id, action, resource_type, resource_id, after_state
         ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
        [
          tenantId,
          'USER',
          toUuidOrNull(actorId),
          'OPTIMIZATION_POLICY_ACTIVATED',
          'OptimizationPolicy',
          policy.id,
          JSON.stringify({
            policyName: policy.policyName,
            policyVersion: policy.policyVersion,
            isActive: true,
          }),
        ],
      );

      return this.toPolicyDto(policy);
    });
  }

  async getActivePolicy(
    tenantId: string,
    policyName = 'DEFAULT',
  ): Promise<OptimizationPolicyResponseDto | null> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const active = await this.repository.findActivePolicy(policyName, client);
      return active ? this.toPolicyDto(active) : null;
    });
  }

  async listPolicies(
    tenantId: string,
    policyName?: string,
  ): Promise<OptimizationPolicyResponseDto[]> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const items = await this.repository.listPolicies(policyName, client);
      return items.map((p) => this.toPolicyDto(p));
    });
  }

  /**
   * Calcula ou reutiliza do cache a matriz de tempo/distância via IRoutingProviderPort (OPT-08).
   */
  async computeOrGetTravelTimeMatrix(
    tenantId: string,
    dto: ComputeTravelTimeMatrixDto,
    atDate: Date = new Date(),
  ): Promise<TravelTimeMatrixResponseDto> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const providerName = this.routingProvider.providerName;
      const defaultTrafficContext = 'ESTIMATED_GEODESIC';
      const candidateHash = TravelTimeMatrix.computeInputHash(
        dto.points,
        providerName,
        defaultTrafficContext,
      );

      if (!dto.forceRefresh) {
        const cached = await this.repository.findLatestTravelTimeMatrixByHash(
          candidateHash,
          client,
        );
        if (cached && cached.isFresh(atDate)) {
          return this.toMatrixDto(cached, atDate, true);
        }
      }

      const computed = await this.routingProvider.computeMatrix(dto.points);
      const matrix = TravelTimeMatrix.create({
        tenantId,
        points: dto.points,
        provider: computed.provider,
        trafficContext: computed.trafficContext,
        entries: computed.entries,
        ttlSeconds: dto.ttlSeconds ?? 900,
        now: atDate,
      });

      await this.repository.saveTravelTimeMatrix(matrix, client);
      return this.toMatrixDto(matrix, atDate, false);
    });
  }

  private toPolicyDto(policy: OptimizationPolicy): OptimizationPolicyResponseDto {
    return {
      id: policy.id,
      tenantId: policy.tenantId,
      policyName: policy.policyName,
      policyVersion: policy.policyVersion,
      isActive: policy.isActive,
      weights: policy.weights,
      lexicographicPriorities: policy.lexicographicPriorities,
      stabilityPenalties: policy.stabilityPenalties,
      defaultTimeBudgetMs: policy.defaultTimeBudgetMs,
      description: policy.description,
      createdAt: policy.createdAt.toISOString(),
      updatedAt: policy.updatedAt.toISOString(),
    };
  }

  private toMatrixDto(
    matrix: TravelTimeMatrix,
    atDate: Date,
    cacheHit: boolean,
  ): TravelTimeMatrixResponseDto {
    return {
      id: matrix.id,
      tenantId: matrix.tenantId,
      originDestHash: matrix.originDestHash,
      provider: matrix.provider,
      trafficContext: matrix.trafficContext,
      pointCount: matrix.pointCount,
      entries: matrix.entries,
      generatedAt: matrix.generatedAt.toISOString(),
      expiresAt: matrix.expiresAt.toISOString(),
      isFresh: matrix.isFresh(atDate),
      cacheHit,
    };
  }
}
