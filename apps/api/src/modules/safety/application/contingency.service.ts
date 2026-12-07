import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { POSTGRES_POOL } from '../../../common/database/database.module';
import { PostgresOutboxRepository } from '../../outbox/infrastructure/postgres-outbox.repository';
import {
  ContingencyPlan,
  computeBreakdownRecommendation,
  type ContingencyStatus,
  type ContingencyStrategy,
  type ContingencyVehicleAllocation,
} from '../domain/contingency-plan.entity';
import {
  CONTINGENCY_REPOSITORY_TOKEN,
  type IContingencyRepository,
} from '../domain/contingency.repository';
import { SafetyDomainError } from '../domain/safety.types';

export interface ContingencyPlanDto {
  id: string;
  tripId: string;
  occurrenceId?: string;
  brokenVehicleId: string;
  activePassengerCount: number;
  strategy: ContingencyStrategy;
  recommendedAllocations: ContingencyVehicleAllocation[];
  recommendationReason: string;
  status: ContingencyStatus;
  approvedAt?: string;
  executedAt?: string;
  version: number;
}

function toUuidOrNull(val?: string | null): string | null {
  if (!val) return null;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val) ? val : null;
}

@Injectable()
export class ContingencyService {
  constructor(
    @Inject(POSTGRES_POOL)
    private readonly pool: Pool,
    @Inject(CONTINGENCY_REPOSITORY_TOKEN)
    private readonly repository: IContingencyRepository,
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

  /**
   * Gera recomendação determinística de contingência de pane sem mutar a Trip.
   */
  async createBreakdownContingency(
    tenantId: string,
    input: {
      tripId: string;
      occurrenceId?: string;
      brokenVehicleId?: string;
    },
    actorId = 'system',
    now: Date = new Date(),
  ): Promise<ContingencyPlanDto> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const ctx = await this.repository.getTripBreakdownContext(input.tripId, client);
      if (!ctx) {
        throw new SafetyDomainError(`Trip not found: ${input.tripId}`, 'TRIP_NOT_FOUND');
      }
      const brokenVehicleId = input.brokenVehicleId ?? ctx.activeVehicleId;
      if (!brokenVehicleId) {
        throw new SafetyDomainError(
          `No active vehicle assigned to trip ${input.tripId}`,
          'NO_ACTIVE_VEHICLE',
        );
      }

      const candidates = await this.repository.listAvailableCandidateVehicles(
        brokenVehicleId,
        client,
      );
      const recommendation = computeBreakdownRecommendation(
        ctx.activePassengerCount,
        candidates,
      );

      const plan = ContingencyPlan.createRecommended({
        tenantId,
        tripId: ctx.tripId,
        occurrenceId: input.occurrenceId,
        brokenVehicleId,
        activePassengerCount: ctx.activePassengerCount,
        recommendation,
        now,
      });

      await this.repository.savePlan(plan, client);

      await this.outboxRepository.append(client, {
        eventId: randomUUID(),
        tenantId,
        aggregateType: 'ContingencyPlan',
        aggregateId: plan.id,
        aggregateVersion: 1,
        schemaVersion: 1,
        occurredAt: now,
        eventType: 'BreakdownContingencyRecommended',
        payload: {
          planId: plan.id,
          tripId: plan.tripId,
          strategy: plan.strategy,
          allocationsCount: plan.recommendedAllocations.length,
        },
      });

      const actorUuid = toUuidOrNull(actorId);
      await client.query(
        `INSERT INTO audit.audit_records (
           tenant_id, actor_type, actor_id, action, resource_type, resource_id, after_state
         ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
        [
          tenantId,
          actorUuid ? 'USER' : 'SYSTEM',
          actorUuid,
          'BREAKDOWN_CONTINGENCY_RECOMMENDED',
          'ContingencyPlan',
          plan.id,
          JSON.stringify({ strategy: plan.strategy, status: plan.status }),
        ],
      );

      return this.toDto(plan);
    });
  }

  async approvePlan(
    tenantId: string,
    planId: string,
    actorId = 'system',
    now: Date = new Date(),
  ): Promise<ContingencyPlanDto> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const plan = await this.repository.findPlanById(planId, client);
      if (!plan) {
        throw new SafetyDomainError(`Contingency plan not found: ${planId}`, 'CONTINGENCY_NOT_FOUND');
      }

      const actorUuid = toUuidOrNull(actorId) ?? undefined;
      plan.approve(actorUuid, now);
      await this.repository.savePlan(plan, client);
      const saved = (await this.repository.findPlanById(planId, client)) ?? plan;

      await client.query(
        `INSERT INTO audit.audit_records (
           tenant_id, actor_type, actor_id, action, resource_type, resource_id, after_state
         ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
        [
          tenantId,
          actorUuid ? 'USER' : 'OPERATOR',
          actorUuid ?? null,
          'BREAKDOWN_CONTINGENCY_APPROVED',
          'ContingencyPlan',
          saved.id,
          JSON.stringify({ status: saved.status }),
        ],
      );

      return this.toDto(saved);
    });
  }

  async executePlan(
    tenantId: string,
    planId: string,
    actorId = 'system',
    now: Date = new Date(),
  ): Promise<ContingencyPlanDto> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const plan = await this.repository.findPlanById(planId, client);
      if (!plan) {
        throw new SafetyDomainError(`Contingency plan not found: ${planId}`, 'CONTINGENCY_NOT_FOUND');
      }

      // Guard human-in-the-loop: bloqueia execução sem aprovação explícita
      plan.markExecuted(now);

      const actorUuid = toUuidOrNull(actorId);
      await this.repository.markVehicleOutOfService(plan.brokenVehicleId, client);

      if (plan.strategy === 'REPLACE_VEHICLE' && plan.recommendedAllocations.length > 0) {
        const replacement = plan.recommendedAllocations[0];
        await this.repository.replaceActiveVehicleAssignment(
          tenantId,
          plan.tripId,
          replacement.vehicleId,
          replacement.vehicleCapacity,
          actorUuid,
          `Breakdown contingency plan ${plan.id}`,
          now,
          client,
        );
      }

      await this.repository.savePlan(plan, client);
      const saved = (await this.repository.findPlanById(planId, client)) ?? plan;

      await this.outboxRepository.append(client, {
        eventId: randomUUID(),
        tenantId,
        aggregateType: 'ContingencyPlan',
        aggregateId: saved.id,
        aggregateVersion: saved.version,
        schemaVersion: 1,
        occurredAt: now,
        eventType: 'BreakdownContingencyExecuted',
        payload: {
          planId: saved.id,
          tripId: saved.tripId,
          brokenVehicleId: saved.brokenVehicleId,
          strategy: saved.strategy,
          allocations: saved.recommendedAllocations.map((a) => ({
            vehicleId: a.vehicleId,
            allocatedSeats: a.allocatedSeats,
          })),
        },
      });

      await client.query(
        `INSERT INTO audit.audit_records (
           tenant_id, actor_type, actor_id, action, resource_type, resource_id, after_state
         ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
        [
          tenantId,
          actorUuid ? 'USER' : 'OPERATOR',
          actorUuid,
          'BREAKDOWN_CONTINGENCY_EXECUTED',
          'ContingencyPlan',
          saved.id,
          JSON.stringify({
            status: saved.status,
            strategy: saved.strategy,
            brokenVehicleId: saved.brokenVehicleId,
          }),
        ],
      );

      return this.toDto(saved);
    });
  }

  async getPlan(tenantId: string, planId: string): Promise<ContingencyPlanDto> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const plan = await this.repository.findPlanById(planId, client);
      if (!plan) {
        throw new SafetyDomainError(`Contingency plan not found: ${planId}`, 'CONTINGENCY_NOT_FOUND');
      }
      return this.toDto(plan);
    });
  }

  private toDto(p: ContingencyPlan): ContingencyPlanDto {
    return {
      id: p.id,
      tripId: p.tripId,
      occurrenceId: p.occurrenceId,
      brokenVehicleId: p.brokenVehicleId,
      activePassengerCount: p.activePassengerCount,
      strategy: p.strategy,
      recommendedAllocations: p.recommendedAllocations,
      recommendationReason: p.recommendationReason,
      status: p.status,
      approvedAt: p.approvedAt?.toISOString(),
      executedAt: p.executedAt?.toISOString(),
      version: p.version,
    };
  }
}
