import { Inject, Injectable } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { POSTGRES_POOL } from '../../../common/database/database.module';
import { Boarding, type BoardingProps } from '../domain/boarding.entity';
import { Dropoff, type DropoffProps } from '../domain/dropoff.entity';
import { PickupWait, type PickupWaitProps } from '../domain/pickup-wait.entity';
import type { PassengerCancellation } from '../domain/passenger-cancellation.entity';
import type {
  BoardingDisputeRecord,
  BoardingEventRecord,
  DropoffEventRecord,
  IBoardingRepository,
  TripPassengerContext,
} from '../domain/boarding.repository';
import {
  type BoardingState,
  type DropoffState,
  type PickupWaitResult,
  BoardingDomainError,
} from '../domain/boarding.types';

interface TripPassengerContextRow {
  id: string;
  tenant_id: string;
  trip_id: string;
  employee_id: string;
  status: string;
  planned_start_at: Date;
  pickup_planned_arrival_at: Date | null;
}

interface BoardingRow {
  id: string;
  tenant_id: string;
  trip_passenger_id: string;
  state: BoardingState;
  driver_confirmed_at: Date | null;
  driver_confirmed_by: string | null;
  passenger_confirmed_at: Date | null;
  passenger_confirmed_by: string | null;
  admin_exception_at: Date | null;
  admin_exception_by: string | null;
  admin_exception_reason: string | null;
  validated_at: Date | null;
  version: string | number;
  created_at: Date;
  updated_at: Date;
}

interface DropoffRow {
  id: string;
  tenant_id: string;
  trip_passenger_id: string;
  state: DropoffState;
  driver_confirmed_at: Date | null;
  driver_confirmed_by: string | null;
  passenger_confirmed_at: Date | null;
  passenger_confirmed_by: string | null;
  admin_exception_at: Date | null;
  admin_exception_by: string | null;
  admin_exception_reason: string | null;
  validated_at: Date | null;
  version: string | number;
  created_at: Date;
  updated_at: Date;
}

interface PickupWaitRow {
  id: string;
  tenant_id: string;
  trip_passenger_id: string;
  vehicle_arrived_at: Date;
  tolerance_started_at: Date;
  tolerance_ends_at: Date;
  tolerance_seconds: number;
  closed_at: Date | null;
  closed_by: string | null;
  result: PickupWaitResult;
  version: string | number;
  created_at: Date;
  updated_at: Date;
}

interface BoardingDisputeRow {
  id: string;
  tenant_id: string;
  boarding_id: string;
  opened_by: string | null;
  reason: string;
  status: 'OPEN' | 'RESOLVED' | 'DISMISSED';
  opened_at: Date;
}

@Injectable()
export class PostgresBoardingRepository implements IBoardingRepository {
  constructor(
    @Inject(POSTGRES_POOL)
    private readonly pool: Pool,
  ) {}

  private getRunner(client?: PoolClient): Pool | PoolClient {
    return client ?? this.pool;
  }

  async findTripPassengerContext(
    tripPassengerId: string,
    client?: PoolClient,
  ): Promise<TripPassengerContext | null> {
    const runner = this.getRunner(client);
    const res = await runner.query<TripPassengerContextRow>(
      `SELECT tp.id, tp.tenant_id, tp.trip_id, tp.employee_id, tp.status,
              t.planned_start_at,
              ps.planned_arrival_at AS pickup_planned_arrival_at
       FROM transport.trip_passengers tp
       INNER JOIN transport.trips t ON t.tenant_id = tp.tenant_id AND t.id = tp.trip_id
       INNER JOIN transport.trip_stops ps ON ps.tenant_id = tp.tenant_id AND ps.id = tp.pickup_stop_id
       WHERE tp.id = $1`,
      [tripPassengerId],
    );

    if (res.rows.length === 0) return null;
    const row = res.rows[0];
    return {
      id: row.id,
      tenantId: row.tenant_id,
      tripId: row.trip_id,
      employeeId: row.employee_id,
      status: row.status,
      plannedStartAt: new Date(row.planned_start_at),
      pickupPlannedArrivalAt: row.pickup_planned_arrival_at
        ? new Date(row.pickup_planned_arrival_at)
        : undefined,
    };
  }

  async updateTripPassengerStatus(
    tripPassengerId: string,
    status: string,
    client?: PoolClient,
  ): Promise<void> {
    const runner = this.getRunner(client);
    await runner.query(
      `UPDATE transport.trip_passengers
       SET status = $1, version = version + 1, updated_at = now()
       WHERE id = $2`,
      [status, tripPassengerId],
    );
  }

  async findBoardingByPassenger(
    tripPassengerId: string,
    client?: PoolClient,
  ): Promise<Boarding | null> {
    const runner = this.getRunner(client);
    const res = await runner.query<BoardingRow>(
      `SELECT id, tenant_id, trip_passenger_id, state,
              driver_confirmed_at, driver_confirmed_by,
              passenger_confirmed_at, passenger_confirmed_by,
              admin_exception_at, admin_exception_by, admin_exception_reason,
              validated_at, version, created_at, updated_at
       FROM transport.boardings
       WHERE trip_passenger_id = $1`,
      [tripPassengerId],
    );

    if (res.rows.length === 0) return null;
    return this.mapToBoarding(res.rows[0]);
  }

  async saveBoarding(boarding: Boarding, client?: PoolClient): Promise<void> {
    const runner = this.getRunner(client);
    const existing = await runner.query<{ version: string | number }>(
      `SELECT version FROM transport.boardings WHERE id = $1`,
      [boarding.id],
    );

    if (existing.rows.length === 0) {
      await runner.query(
        `INSERT INTO transport.boardings (
           id, tenant_id, trip_passenger_id, state,
           driver_confirmed_at, driver_confirmed_by,
           passenger_confirmed_at, passenger_confirmed_by,
           admin_exception_at, admin_exception_by, admin_exception_reason,
           validated_at, version, created_at, updated_at
         ) VALUES (
           $1, $2, $3, $4,
           $5, $6,
           $7, $8,
           $9, $10, $11,
           $12, $13, $14, $15
         )`,
        [
          boarding.id,
          boarding.tenantId,
          boarding.tripPassengerId,
          boarding.state,
          boarding.driverConfirmedAt ?? null,
          boarding.driverConfirmedBy ?? null,
          boarding.passengerConfirmedAt ?? null,
          boarding.passengerConfirmedBy ?? null,
          boarding.adminExceptionAt ?? null,
          boarding.adminExceptionBy ?? null,
          boarding.adminExceptionReason ?? null,
          boarding.validatedAt ?? null,
          boarding.version,
          boarding.createdAt,
          boarding.updatedAt,
        ],
      );
    } else {
      const updateRes = await runner.query(
        `UPDATE transport.boardings SET
           state = $1,
           driver_confirmed_at = $2,
           driver_confirmed_by = $3,
           passenger_confirmed_at = $4,
           passenger_confirmed_by = $5,
           admin_exception_at = $6,
           admin_exception_by = $7,
           admin_exception_reason = $8,
           validated_at = $9,
           version = version + 1,
           updated_at = $10
         WHERE id = $11 AND tenant_id = $12 AND version = $13
         RETURNING version`,
        [
          boarding.state,
          boarding.driverConfirmedAt ?? null,
          boarding.driverConfirmedBy ?? null,
          boarding.passengerConfirmedAt ?? null,
          boarding.passengerConfirmedBy ?? null,
          boarding.adminExceptionAt ?? null,
          boarding.adminExceptionBy ?? null,
          boarding.adminExceptionReason ?? null,
          boarding.validatedAt ?? null,
          boarding.updatedAt,
          boarding.id,
          boarding.tenantId,
          boarding.version,
        ],
      );

      if (updateRes.rowCount === 0) {
        throw new BoardingDomainError(
          `Boarding optimistic lock conflict for id ${boarding.id}`,
          'OPTIMISTIC_LOCK_CONFLICT',
        );
      }
    }
  }

  async appendBoardingEvent(event: BoardingEventRecord, client?: PoolClient): Promise<void> {
    const runner = this.getRunner(client);
    await runner.query(
      `INSERT INTO transport.boarding_events (
         id, tenant_id, boarding_id, event_type, actor_type, actor_id,
         recorded_at_device, received_at_server, metadata
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb)`,
      [
        event.id,
        event.tenantId,
        event.boardingId,
        event.eventType,
        event.actorType,
        event.actorId ?? null,
        event.recordedAtDevice ?? null,
        event.receivedAtServer,
        JSON.stringify(event.metadata),
      ],
    );
  }

  async saveBoardingDispute(dispute: BoardingDisputeRecord, client?: PoolClient): Promise<void> {
    const runner = this.getRunner(client);
    await runner.query(
      `INSERT INTO transport.boarding_disputes (
         id, tenant_id, boarding_id, opened_by, reason, status, opened_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        dispute.id,
        dispute.tenantId,
        dispute.boardingId,
        dispute.openedBy ?? null,
        dispute.reason,
        dispute.status,
        dispute.openedAt,
      ],
    );
  }

  async listBoardingDisputes(
    boardingId: string,
    client?: PoolClient,
  ): Promise<BoardingDisputeRecord[]> {
    const runner = this.getRunner(client);
    const res = await runner.query<BoardingDisputeRow>(
      `SELECT id, tenant_id, boarding_id, opened_by, reason, status, opened_at
       FROM transport.boarding_disputes
       WHERE boarding_id = $1
       ORDER BY opened_at ASC`,
      [boardingId],
    );

    return res.rows.map((r) => ({
      id: r.id,
      tenantId: r.tenant_id,
      boardingId: r.boarding_id,
      openedBy: r.opened_by ?? undefined,
      reason: r.reason,
      status: r.status,
      openedAt: new Date(r.opened_at),
    }));
  }

  async findPickupWaitByPassenger(
    tripPassengerId: string,
    client?: PoolClient,
  ): Promise<PickupWait | null> {
    const runner = this.getRunner(client);
    const res = await runner.query<PickupWaitRow>(
      `SELECT id, tenant_id, trip_passenger_id, vehicle_arrived_at,
              tolerance_started_at, tolerance_ends_at, tolerance_seconds,
              closed_at, closed_by, result, version, created_at, updated_at
       FROM transport.pickup_waits
       WHERE trip_passenger_id = $1`,
      [tripPassengerId],
    );

    if (res.rows.length === 0) return null;
    const row = res.rows[0];
    const props: PickupWaitProps = {
      id: row.id,
      tenantId: row.tenant_id,
      tripPassengerId: row.trip_passenger_id,
      vehicleArrivedAt: new Date(row.vehicle_arrived_at),
      toleranceStartedAt: new Date(row.tolerance_started_at),
      toleranceEndsAt: new Date(row.tolerance_ends_at),
      toleranceSeconds: Number(row.tolerance_seconds),
      closedAt: row.closed_at ? new Date(row.closed_at) : undefined,
      closedBy: row.closed_by ?? undefined,
      result: row.result,
      version: Number(row.version),
      createdAt: new Date(row.created_at),
      updatedAt: new Date(row.updated_at),
    };
    return PickupWait.reconstitute(props);
  }

  async savePickupWait(wait: PickupWait, client?: PoolClient): Promise<void> {
    const runner = this.getRunner(client);
    const existing = await runner.query<{ version: string | number }>(
      `SELECT version FROM transport.pickup_waits WHERE id = $1`,
      [wait.id],
    );

    if (existing.rows.length === 0) {
      await runner.query(
        `INSERT INTO transport.pickup_waits (
           id, tenant_id, trip_passenger_id, vehicle_arrived_at,
           tolerance_started_at, tolerance_ends_at, tolerance_seconds,
           closed_at, closed_by, result, version, created_at, updated_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
        [
          wait.id,
          wait.tenantId,
          wait.tripPassengerId,
          wait.vehicleArrivedAt,
          wait.toleranceStartedAt,
          wait.toleranceEndsAt,
          wait.toleranceSeconds,
          wait.closedAt ?? null,
          wait.closedBy ?? null,
          wait.result,
          wait.version,
          wait.createdAt,
          wait.updatedAt,
        ],
      );
    } else {
      const updateRes = await runner.query(
        `UPDATE transport.pickup_waits SET
           closed_at = $1,
           closed_by = $2,
           result = $3,
           version = version + 1,
           updated_at = $4
         WHERE id = $5 AND tenant_id = $6 AND version = $7
         RETURNING version`,
        [
          wait.closedAt ?? null,
          wait.closedBy ?? null,
          wait.result,
          wait.updatedAt,
          wait.id,
          wait.tenantId,
          wait.version,
        ],
      );

      if (updateRes.rowCount === 0) {
        throw new BoardingDomainError(
          `PickupWait optimistic lock conflict for id ${wait.id}`,
          'OPTIMISTIC_LOCK_CONFLICT',
        );
      }
    }
  }

  async savePassengerCancellation(
    cancellation: PassengerCancellation,
    client?: PoolClient,
  ): Promise<void> {
    const runner = this.getRunner(client);
    await runner.query(
      `INSERT INTO transport.passenger_cancellations (
         id, tenant_id, trip_passenger_id, requested_by, requested_at,
         reason, cancellation_type, cutoff_snapshot_seconds, approved_by, status
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [
        cancellation.id,
        cancellation.tenantId,
        cancellation.tripPassengerId,
        cancellation.requestedBy ?? null,
        cancellation.requestedAt,
        cancellation.reason,
        cancellation.cancellationType,
        cancellation.cutoffSnapshotSeconds,
        cancellation.approvedBy ?? null,
        cancellation.status,
      ],
    );
  }

  async findDropoffByPassenger(
    tripPassengerId: string,
    client?: PoolClient,
  ): Promise<Dropoff | null> {
    const runner = this.getRunner(client);
    const res = await runner.query<DropoffRow>(
      `SELECT id, tenant_id, trip_passenger_id, state,
              driver_confirmed_at, driver_confirmed_by,
              passenger_confirmed_at, passenger_confirmed_by,
              admin_exception_at, admin_exception_by, admin_exception_reason,
              validated_at, version, created_at, updated_at
       FROM transport.dropoffs
       WHERE trip_passenger_id = $1`,
      [tripPassengerId],
    );

    if (res.rows.length === 0) return null;
    return this.mapToDropoff(res.rows[0]);
  }

  async saveDropoff(dropoff: Dropoff, client?: PoolClient): Promise<void> {
    const runner = this.getRunner(client);
    const existing = await runner.query<{ version: string | number }>(
      `SELECT version FROM transport.dropoffs WHERE id = $1`,
      [dropoff.id],
    );

    if (existing.rows.length === 0) {
      await runner.query(
        `INSERT INTO transport.dropoffs (
           id, tenant_id, trip_passenger_id, state,
           driver_confirmed_at, driver_confirmed_by,
           passenger_confirmed_at, passenger_confirmed_by,
           admin_exception_at, admin_exception_by, admin_exception_reason,
           validated_at, version, created_at, updated_at
         ) VALUES (
           $1, $2, $3, $4,
           $5, $6,
           $7, $8,
           $9, $10, $11,
           $12, $13, $14, $15
         )`,
        [
          dropoff.id,
          dropoff.tenantId,
          dropoff.tripPassengerId,
          dropoff.state,
          dropoff.driverConfirmedAt ?? null,
          dropoff.driverConfirmedBy ?? null,
          dropoff.passengerConfirmedAt ?? null,
          dropoff.passengerConfirmedBy ?? null,
          dropoff.adminExceptionAt ?? null,
          dropoff.adminExceptionBy ?? null,
          dropoff.adminExceptionReason ?? null,
          dropoff.validatedAt ?? null,
          dropoff.version,
          dropoff.createdAt,
          dropoff.updatedAt,
        ],
      );
    } else {
      const updateRes = await runner.query(
        `UPDATE transport.dropoffs SET
           state = $1,
           driver_confirmed_at = $2,
           driver_confirmed_by = $3,
           passenger_confirmed_at = $4,
           passenger_confirmed_by = $5,
           admin_exception_at = $6,
           admin_exception_by = $7,
           admin_exception_reason = $8,
           validated_at = $9,
           version = version + 1,
           updated_at = $10
         WHERE id = $11 AND tenant_id = $12 AND version = $13
         RETURNING version`,
        [
          dropoff.state,
          dropoff.driverConfirmedAt ?? null,
          dropoff.driverConfirmedBy ?? null,
          dropoff.passengerConfirmedAt ?? null,
          dropoff.passengerConfirmedBy ?? null,
          dropoff.adminExceptionAt ?? null,
          dropoff.adminExceptionBy ?? null,
          dropoff.adminExceptionReason ?? null,
          dropoff.validatedAt ?? null,
          dropoff.updatedAt,
          dropoff.id,
          dropoff.tenantId,
          dropoff.version,
        ],
      );

      if (updateRes.rowCount === 0) {
        throw new BoardingDomainError(
          `Dropoff optimistic lock conflict for id ${dropoff.id}`,
          'OPTIMISTIC_LOCK_CONFLICT',
        );
      }
    }
  }

  async appendDropoffEvent(event: DropoffEventRecord, client?: PoolClient): Promise<void> {
    const runner = this.getRunner(client);
    await runner.query(
      `INSERT INTO transport.dropoff_events (
         id, tenant_id, dropoff_id, event_type, actor_type, actor_id,
         recorded_at_device, received_at_server, metadata
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb)`,
      [
        event.id,
        event.tenantId,
        event.dropoffId,
        event.eventType,
        event.actorType,
        event.actorId ?? null,
        event.recordedAtDevice ?? null,
        event.receivedAtServer,
        JSON.stringify(event.metadata),
      ],
    );
  }

  private mapToBoarding(row: BoardingRow): Boarding {
    const props: BoardingProps = {
      id: row.id,
      tenantId: row.tenant_id,
      tripPassengerId: row.trip_passenger_id,
      state: row.state,
      driverConfirmedAt: row.driver_confirmed_at ? new Date(row.driver_confirmed_at) : undefined,
      driverConfirmedBy: row.driver_confirmed_by ?? undefined,
      passengerConfirmedAt: row.passenger_confirmed_at
        ? new Date(row.passenger_confirmed_at)
        : undefined,
      passengerConfirmedBy: row.passenger_confirmed_by ?? undefined,
      adminExceptionAt: row.admin_exception_at ? new Date(row.admin_exception_at) : undefined,
      adminExceptionBy: row.admin_exception_by ?? undefined,
      adminExceptionReason: row.admin_exception_reason ?? undefined,
      validatedAt: row.validated_at ? new Date(row.validated_at) : undefined,
      version: Number(row.version),
      createdAt: new Date(row.created_at),
      updatedAt: new Date(row.updated_at),
    };
    return Boarding.reconstitute(props);
  }

  private mapToDropoff(row: DropoffRow): Dropoff {
    const props: DropoffProps = {
      id: row.id,
      tenantId: row.tenant_id,
      tripPassengerId: row.trip_passenger_id,
      state: row.state,
      driverConfirmedAt: row.driver_confirmed_at ? new Date(row.driver_confirmed_at) : undefined,
      driverConfirmedBy: row.driver_confirmed_by ?? undefined,
      passengerConfirmedAt: row.passenger_confirmed_at
        ? new Date(row.passenger_confirmed_at)
        : undefined,
      passengerConfirmedBy: row.passenger_confirmed_by ?? undefined,
      adminExceptionAt: row.admin_exception_at ? new Date(row.admin_exception_at) : undefined,
      adminExceptionBy: row.admin_exception_by ?? undefined,
      adminExceptionReason: row.admin_exception_reason ?? undefined,
      validatedAt: row.validated_at ? new Date(row.validated_at) : undefined,
      version: Number(row.version),
      createdAt: new Date(row.created_at),
      updatedAt: new Date(row.updated_at),
    };
    return Dropoff.reconstitute(props);
  }
}
