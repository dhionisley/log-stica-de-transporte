import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { POSTGRES_POOL } from '../../../common/database/database.module';
import {
  ContingencyPlan,
  type CandidateVehicleForContingency,
  type ContingencyPlanProps,
  type ContingencyStatus,
  type ContingencyStrategy,
  type ContingencyVehicleAllocation,
} from '../domain/contingency-plan.entity';
import type {
  IContingencyRepository,
  TripBreakdownContext,
} from '../domain/contingency.repository';
import { SafetyDomainError } from '../domain/safety.types';

interface ContingencyRow {
  id: string;
  tenant_id: string;
  trip_id: string;
  occurrence_id: string | null;
  broken_vehicle_id: string;
  active_passenger_count: number;
  strategy: ContingencyStrategy;
  recommended_allocations: ContingencyVehicleAllocation[];
  recommendation_reason: string;
  status: ContingencyStatus;
  approved_by: string | null;
  approved_at: Date | null;
  executed_at: Date | null;
  version: string | number;
  created_at: Date;
}

@Injectable()
export class PostgresContingencyRepository implements IContingencyRepository {
  constructor(
    @Inject(POSTGRES_POOL)
    private readonly pool: Pool,
  ) {}

  private getRunner(client?: PoolClient): Pool | PoolClient {
    return client ?? this.pool;
  }

  async getTripBreakdownContext(
    tripId: string,
    client?: PoolClient,
  ): Promise<TripBreakdownContext | null> {
    const runner = this.getRunner(client);
    const res = await runner.query<{
      id: string;
      status: string;
      vehicle_id: string | null;
      pax_count: string;
    }>(
      `SELECT t.id, t.status, va.vehicle_id,
              (SELECT COALESCE(SUM(tp.seat_units), 0)::text
               FROM transport.trip_passengers tp
               WHERE tp.trip_id = t.id AND tp.status NOT IN ('CANCELLED', 'NO_SHOW', 'DROPPED_OFF')) AS pax_count
       FROM transport.trips t
       LEFT JOIN transport.vehicle_assignments va
         ON va.tenant_id = t.tenant_id AND va.trip_id = t.id AND va.status = 'ACTIVE'
       WHERE t.id = $1
       LIMIT 1`,
      [tripId],
    );
    if (res.rows.length === 0) return null;
    const row = res.rows[0];
    return {
      tripId: row.id,
      tripStatus: row.status,
      activeVehicleId: row.vehicle_id ?? undefined,
      activePassengerCount: Number(row.pax_count),
    };
  }

  async listAvailableCandidateVehicles(
    excludeVehicleId: string,
    client?: PoolClient,
  ): Promise<CandidateVehicleForContingency[]> {
    const runner = this.getRunner(client);
    const res = await runner.query<{ id: string; fleet_code: string; capacity: number }>(
      `SELECT id, fleet_code, capacity
       FROM fleet.vehicles
       WHERE status = 'ACTIVE'
         AND operational_status = 'AVAILABLE'
         AND id <> $1
       ORDER BY capacity ASC`,
      [excludeVehicleId],
    );
    return res.rows.map((r) => ({
      vehicleId: r.id,
      fleetCode: r.fleet_code,
      capacity: Number(r.capacity),
    }));
  }

  async savePlan(plan: ContingencyPlan, client?: PoolClient): Promise<void> {
    const runner = this.getRunner(client);
    const existing = await runner.query<{ version: string | number }>(
      `SELECT version FROM safety.contingency_plans WHERE id = $1`,
      [plan.id],
    );

    if (existing.rows.length === 0) {
      await runner.query(
        `INSERT INTO safety.contingency_plans (
           id, tenant_id, trip_id, occurrence_id, broken_vehicle_id, active_passenger_count,
           strategy, recommended_allocations, recommendation_reason, status,
           approved_by, approved_at, executed_at, version, created_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10, $11, $12, $13, $14, $15)`,
        [
          plan.id,
          plan.tenantId,
          plan.tripId,
          plan.occurrenceId ?? null,
          plan.brokenVehicleId,
          plan.activePassengerCount,
          plan.strategy,
          JSON.stringify(plan.recommendedAllocations),
          plan.recommendationReason,
          plan.status,
          plan.approvedBy ?? null,
          plan.approvedAt ?? null,
          plan.executedAt ?? null,
          plan.version,
          plan.createdAt,
        ],
      );
    } else {
      const res = await runner.query(
        `UPDATE safety.contingency_plans SET
           status = $1,
           approved_by = $2,
           approved_at = $3,
           executed_at = $4,
           version = version + 1
         WHERE id = $5 AND tenant_id = $6 AND version = $7
         RETURNING version`,
        [
          plan.status,
          plan.approvedBy ?? null,
          plan.approvedAt ?? null,
          plan.executedAt ?? null,
          plan.id,
          plan.tenantId,
          plan.version,
        ],
      );
      if (res.rowCount === 0) {
        throw new SafetyDomainError(
          `Optimistic lock conflict for contingency plan ${plan.id}`,
          'OPTIMISTIC_LOCK_CONFLICT',
        );
      }
    }
  }

  async findPlanById(id: string, client?: PoolClient): Promise<ContingencyPlan | null> {
    const runner = this.getRunner(client);
    const res = await runner.query<ContingencyRow>(
      `SELECT id, tenant_id, trip_id, occurrence_id, broken_vehicle_id, active_passenger_count,
              strategy, recommended_allocations, recommendation_reason, status,
              approved_by, approved_at, executed_at, version, created_at
       FROM safety.contingency_plans
       WHERE id = $1`,
      [id],
    );
    if (res.rows.length === 0) return null;
    const r = res.rows[0];
    const props: ContingencyPlanProps = {
      id: r.id,
      tenantId: r.tenant_id,
      tripId: r.trip_id,
      occurrenceId: r.occurrence_id ?? undefined,
      brokenVehicleId: r.broken_vehicle_id,
      activePassengerCount: Number(r.active_passenger_count),
      strategy: r.strategy,
      recommendedAllocations: Array.isArray(r.recommended_allocations)
        ? r.recommended_allocations
        : [],
      recommendationReason: r.recommendation_reason,
      status: r.status,
      approvedBy: r.approved_by ?? undefined,
      approvedAt: r.approved_at ? new Date(r.approved_at) : undefined,
      executedAt: r.executed_at ? new Date(r.executed_at) : undefined,
      version: Number(r.version),
      createdAt: new Date(r.created_at),
    };
    return ContingencyPlan.reconstitute(props);
  }

  async markVehicleOutOfService(vehicleId: string, client?: PoolClient): Promise<void> {
    const runner = this.getRunner(client);
    await runner.query(
      `UPDATE fleet.vehicles
       SET operational_status = 'OUT_OF_SERVICE', version = version + 1, updated_at = now()
       WHERE id = $1`,
      [vehicleId],
    );
  }

  async replaceActiveVehicleAssignment(
    tenantId: string,
    tripId: string,
    newVehicleId: string,
    newCapacitySnapshot: number,
    assignedBy: string | null,
    reason: string,
    now: Date,
    client?: PoolClient,
  ): Promise<void> {
    const runner = this.getRunner(client);

    // Preserva histórico temporal append-only: encerra alocação anterior como REPLACED
    await runner.query(
      `UPDATE transport.vehicle_assignments
       SET status = 'REPLACED', effective_to = $1
       WHERE trip_id = $2 AND status = 'ACTIVE'`,
      [now, tripId],
    );

    await runner.query(
      `INSERT INTO transport.vehicle_assignments (
         id, tenant_id, trip_id, vehicle_id, effective_from, status,
         capacity_snapshot, assigned_by, reason, created_at
       ) VALUES ($1, $2, $3, $4, $5, 'ACTIVE', $6, $7, $8, $5)`,
      [
        randomUUID(),
        tenantId,
        tripId,
        newVehicleId,
        now,
        newCapacitySnapshot,
        assignedBy,
        reason,
      ],
    );
  }
}
