import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { POSTGRES_POOL } from '../../../common/database/database.module';
import { PostgresOutboxRepository } from '../../outbox/infrastructure/postgres-outbox.repository';
import { Boarding } from '../domain/boarding.entity';
import { Dropoff } from '../domain/dropoff.entity';
import { PickupWait } from '../domain/pickup-wait.entity';
import { PassengerCancellation } from '../domain/passenger-cancellation.entity';
import {
  BOARDING_REPOSITORY_TOKEN,
  type BoardingDisputeRecord,
  type IBoardingRepository,
} from '../domain/boarding.repository';
import {
  type BoardingState,
  type DropoffState,
  type PassengerCancellationType,
  type PickupWaitResult,
  BoardingDomainError,
} from '../domain/boarding.types';
import { toIntegrationPayload } from '../domain/boarding.events';

export interface BoardingResponseDto {
  id: string;
  tripPassengerId: string;
  state: BoardingState;
  driverConfirmedAt?: string;
  passengerConfirmedAt?: string;
  adminExceptionAt?: string;
  adminExceptionReason?: string;
  validatedAt?: string;
  version: number;
}

export interface DropoffResponseDto {
  id: string;
  tripPassengerId: string;
  state: DropoffState;
  driverConfirmedAt?: string;
  passengerConfirmedAt?: string;
  validatedAt?: string;
  version: number;
}

export interface PickupWaitResponseDto {
  id: string;
  tripPassengerId: string;
  vehicleArrivedAt: string;
  toleranceEndsAt: string;
  toleranceSeconds: number;
  closedAt?: string;
  result: PickupWaitResult;
}

export interface PassengerCancellationResponseDto {
  id: string;
  tripPassengerId: string;
  reason: string;
  cancellationType: PassengerCancellationType;
  cutoffSnapshotSeconds: number;
  status: string;
  requestedAt: string;
}

export class TripPassengerNotFoundError extends Error {
  constructor(id: string) {
    super(`Trip passenger not found: ${id}`);
    this.name = 'TripPassengerNotFoundError';
  }
}

function toUuidOrNull(val?: string | null): string | null {
  if (!val) return null;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val)
    ? val
    : null;
}

@Injectable()
export class BoardingManagementService {
  constructor(
    @Inject(POSTGRES_POOL)
    private readonly pool: Pool,
    @Inject(BOARDING_REPOSITORY_TOKEN)
    private readonly repository: IBoardingRepository,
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

  async confirmBoarding(
    tenantId: string,
    tripPassengerId: string,
    actorType: 'DRIVER' | 'PASSENGER',
    actorId = 'system',
    recordedAtDevice?: Date,
    now: Date = new Date(),
  ): Promise<BoardingResponseDto> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const ctx = await this.repository.findTripPassengerContext(tripPassengerId, client);
      if (!ctx) {
        throw new TripPassengerNotFoundError(tripPassengerId);
      }
      if (ctx.status === 'CANCELLED' || ctx.status === 'NO_SHOW') {
        throw new BoardingDomainError(
          `Cannot confirm boarding for passenger in status ${ctx.status}`,
        );
      }

      let boarding = await this.repository.findBoardingByPassenger(tripPassengerId, client);
      if (!boarding) {
        boarding = Boarding.initialize({ tenantId, tripPassengerId, now });
      }

      const actorUuid = toUuidOrNull(actorId) ?? undefined;
      if (actorType === 'DRIVER') {
        boarding.confirmByDriver(actorUuid, now);
      } else {
        boarding.confirmByPassenger(actorUuid, now);
      }

      await this.repository.saveBoarding(boarding, client);
      await this.repository.appendBoardingEvent(
        {
          id: randomUUID(),
          tenantId,
          boardingId: boarding.id,
          eventType: actorType === 'DRIVER' ? 'DRIVER_CONFIRMED' : 'PASSENGER_CONFIRMED',
          actorType,
          actorId: actorUuid,
          recordedAtDevice,
          receivedAtServer: now,
          metadata: { resultingState: boarding.state },
        },
        client,
      );

      if (boarding.state === 'VALIDATED') {
        await this.repository.updateTripPassengerStatus(tripPassengerId, 'ONBOARD', client);
        const wait = await this.repository.findPickupWaitByPassenger(tripPassengerId, client);
        if (wait) {
          wait.closeAsBoarded(now);
          await this.repository.savePickupWait(wait, client);
        }
      }

      await this.outboxRepository.append(client, {
        eventId: randomUUID(),
        tenantId,
        aggregateType: 'Boarding',
        aggregateId: boarding.id,
        aggregateVersion: boarding.version,
        schemaVersion: 1,
        occurredAt: now,
        eventType: boarding.state === 'VALIDATED' ? 'BoardingValidated' : 'BoardingConfirmationRecorded',
        payload: toIntegrationPayload({
          boardingId: boarding.id,
          tripId: ctx.tripId,
          tripPassengerId,
          actorType,
          state: boarding.state,
        }),
      });

      await client.query(
        `INSERT INTO audit.audit_records (
           tenant_id, actor_type, actor_id, action, resource_type, resource_id, after_state
         ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
        [
          tenantId,
          actorType,
          actorUuid ?? null,
          boarding.state === 'VALIDATED' ? 'BOARDING_VALIDATED' : 'BOARDING_CONFIRMED',
          'Boarding',
          boarding.id,
          JSON.stringify({ tripPassengerId, state: boarding.state }),
        ],
      );

      return this.toBoardingDto(boarding);
    });
  }

  async applyBoardingAdminException(
    tenantId: string,
    tripPassengerId: string,
    reason: string,
    actorId = 'system',
    now: Date = new Date(),
  ): Promise<BoardingResponseDto> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const ctx = await this.repository.findTripPassengerContext(tripPassengerId, client);
      if (!ctx) {
        throw new TripPassengerNotFoundError(tripPassengerId);
      }

      const boarding = await this.repository.findBoardingByPassenger(tripPassengerId, client);
      if (!boarding) {
        throw new BoardingDomainError('Boarding has not been confirmed by driver yet');
      }

      const actorUuid = toUuidOrNull(actorId) ?? undefined;
      boarding.applyAdminException(actorUuid, reason, now);
      await this.repository.saveBoarding(boarding, client);
      await this.repository.updateTripPassengerStatus(tripPassengerId, 'ONBOARD', client);

      await this.repository.appendBoardingEvent(
        {
          id: randomUUID(),
          tenantId,
          boardingId: boarding.id,
          eventType: 'ADMIN_EXCEPTION_APPLIED',
          actorType: 'ADMIN',
          actorId: actorUuid,
          receivedAtServer: now,
          metadata: { reason },
        },
        client,
      );

      await this.outboxRepository.append(client, {
        eventId: randomUUID(),
        tenantId,
        aggregateType: 'Boarding',
        aggregateId: boarding.id,
        aggregateVersion: boarding.version,
        schemaVersion: 1,
        occurredAt: now,
        eventType: 'BoardingAdminExceptionApplied',
        payload: toIntegrationPayload({
          boardingId: boarding.id,
          tripId: ctx.tripId,
          tripPassengerId,
          reason,
        }),
      });

      await client.query(
        `INSERT INTO audit.audit_records (
           tenant_id, actor_type, actor_id, action, resource_type, resource_id, after_state
         ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
        [
          tenantId,
          'ADMIN',
          actorUuid ?? null,
          'BOARDING_ADMIN_EXCEPTION',
          'Boarding',
          boarding.id,
          JSON.stringify({ tripPassengerId, state: boarding.state, reason }),
        ],
      );

      return this.toBoardingDto(boarding);
    });
  }

  async contestBoarding(
    tenantId: string,
    tripPassengerId: string,
    reason: string,
    actorId = 'system',
    now: Date = new Date(),
  ): Promise<{ boarding: BoardingResponseDto; dispute: BoardingDisputeRecord }> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const ctx = await this.repository.findTripPassengerContext(tripPassengerId, client);
      if (!ctx) {
        throw new TripPassengerNotFoundError(tripPassengerId);
      }

      const boarding = await this.repository.findBoardingByPassenger(tripPassengerId, client);
      if (!boarding) {
        throw new BoardingDomainError('Boarding not found for passenger');
      }

      const actorUuid = toUuidOrNull(actorId) ?? undefined;
      boarding.contestByPassenger(reason, now);
      await this.repository.saveBoarding(boarding, client);

      const dispute: BoardingDisputeRecord = {
        id: randomUUID(),
        tenantId,
        boardingId: boarding.id,
        openedBy: actorUuid,
        reason: reason.trim(),
        status: 'OPEN',
        openedAt: now,
      };
      await this.repository.saveBoardingDispute(dispute, client);

      await this.repository.appendBoardingEvent(
        {
          id: randomUUID(),
          tenantId,
          boardingId: boarding.id,
          eventType: 'PASSENGER_CONTESTED',
          actorType: 'PASSENGER',
          actorId: actorUuid,
          receivedAtServer: now,
          metadata: { disputeId: dispute.id, reason: dispute.reason },
        },
        client,
      );

      await this.outboxRepository.append(client, {
        eventId: randomUUID(),
        tenantId,
        aggregateType: 'Boarding',
        aggregateId: boarding.id,
        aggregateVersion: boarding.version,
        schemaVersion: 1,
        occurredAt: now,
        eventType: 'BoardingContested',
        payload: toIntegrationPayload({
          boardingId: boarding.id,
          disputeId: dispute.id,
          tripPassengerId,
          reason: dispute.reason,
        }),
      });

      return { boarding: this.toBoardingDto(boarding), dispute };
    });
  }

  async startPickupWait(
    tenantId: string,
    tripPassengerId: string,
    arrivedAt: Date = new Date(),
  ): Promise<PickupWaitResponseDto> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const ctx = await this.repository.findTripPassengerContext(tripPassengerId, client);
      if (!ctx) {
        throw new TripPassengerNotFoundError(tripPassengerId);
      }

      let wait = await this.repository.findPickupWaitByPassenger(tripPassengerId, client);
      if (!wait) {
        wait = PickupWait.start({ tenantId, tripPassengerId, vehicleArrivedAt: arrivedAt });
        await this.repository.savePickupWait(wait, client);
        await this.repository.updateTripPassengerStatus(tripPassengerId, 'WAITING_PICKUP', client);
      }

      return this.toPickupWaitDto(wait);
    });
  }

  async closePickupWaitAsNoShow(
    tenantId: string,
    tripPassengerId: string,
    actorId = 'system',
    now: Date = new Date(),
  ): Promise<PickupWaitResponseDto> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const ctx = await this.repository.findTripPassengerContext(tripPassengerId, client);
      if (!ctx) {
        throw new TripPassengerNotFoundError(tripPassengerId);
      }

      const wait = await this.repository.findPickupWaitByPassenger(tripPassengerId, client);
      if (!wait) {
        throw new BoardingDomainError('Pickup wait tolerance timer was not started');
      }

      const actorUuid = toUuidOrNull(actorId) ?? undefined;
      wait.closeAsNoShow(actorUuid, now);
      await this.repository.savePickupWait(wait, client);
      await this.repository.updateTripPassengerStatus(tripPassengerId, 'NO_SHOW', client);

      await this.outboxRepository.append(client, {
        eventId: randomUUID(),
        tenantId,
        aggregateType: 'TripPassenger',
        aggregateId: tripPassengerId,
        aggregateVersion: wait.version,
        schemaVersion: 1,
        occurredAt: now,
        eventType: 'PassengerMarkedNoShow',
        payload: toIntegrationPayload({
          tripId: ctx.tripId,
          tripPassengerId,
          waitId: wait.id,
          toleranceSeconds: wait.toleranceSeconds,
        }),
      });

      await client.query(
        `INSERT INTO audit.audit_records (
           tenant_id, actor_type, actor_id, action, resource_type, resource_id, after_state
         ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
        [
          tenantId,
          'DRIVER',
          actorUuid ?? null,
          'PASSENGER_NO_SHOW',
          'TripPassenger',
          tripPassengerId,
          JSON.stringify({ waitId: wait.id, toleranceSeconds: wait.toleranceSeconds }),
        ],
      );

      return this.toPickupWaitDto(wait);
    });
  }

  async cancelPassenger(
    tenantId: string,
    tripPassengerId: string,
    reason: string,
    isAdminException: boolean,
    actorId = 'system',
    now: Date = new Date(),
  ): Promise<PassengerCancellationResponseDto> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const ctx = await this.repository.findTripPassengerContext(tripPassengerId, client);
      if (!ctx) {
        throw new TripPassengerNotFoundError(tripPassengerId);
      }
      if (ctx.status === 'ONBOARD' || ctx.status === 'DROPPED_OFF') {
        throw new BoardingDomainError(
          `Cannot cancel passenger in status ${ctx.status}`,
        );
      }

      const actorUuid = toUuidOrNull(actorId) ?? undefined;
      const scheduledPickupAt = ctx.pickupPlannedArrivalAt ?? ctx.plannedStartAt;

      const cancellation = isAdminException
        ? PassengerCancellation.applyAdminException({
            tenantId,
            tripPassengerId,
            reason,
            approvedBy: actorUuid,
            now,
          })
        : PassengerCancellation.requestRegular({
            tenantId,
            tripPassengerId,
            scheduledPickupAt,
            reason,
            requestedBy: actorUuid,
            now,
          });

      await this.repository.savePassengerCancellation(cancellation, client);
      await this.repository.updateTripPassengerStatus(tripPassengerId, 'CANCELLED', client);

      await this.outboxRepository.append(client, {
        eventId: randomUUID(),
        tenantId,
        aggregateType: 'TripPassenger',
        aggregateId: tripPassengerId,
        aggregateVersion: 1,
        schemaVersion: 1,
        occurredAt: now,
        eventType: 'TripPassengerCancelled',
        payload: toIntegrationPayload({
          tripId: ctx.tripId,
          tripPassengerId,
          cancellationType: cancellation.cancellationType,
          cutoffSnapshotSeconds: cancellation.cutoffSnapshotSeconds,
          reason: cancellation.reason,
        }),
      });

      await client.query(
        `INSERT INTO audit.audit_records (
           tenant_id, actor_type, actor_id, action, resource_type, resource_id, after_state
         ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
        [
          tenantId,
          isAdminException ? 'ADMIN' : 'PASSENGER',
          actorUuid ?? null,
          'PASSENGER_CANCELLED',
          'TripPassenger',
          tripPassengerId,
          JSON.stringify({
            cancellationType: cancellation.cancellationType,
            cutoffSnapshotSeconds: cancellation.cutoffSnapshotSeconds,
            reason: cancellation.reason,
          }),
        ],
      );

      return {
        id: cancellation.id,
        tripPassengerId: cancellation.tripPassengerId,
        reason: cancellation.reason,
        cancellationType: cancellation.cancellationType,
        cutoffSnapshotSeconds: cancellation.cutoffSnapshotSeconds,
        status: cancellation.status,
        requestedAt: cancellation.requestedAt.toISOString(),
      };
    });
  }

  async confirmDropoff(
    tenantId: string,
    tripPassengerId: string,
    actorType: 'DRIVER' | 'PASSENGER',
    actorId = 'system',
    recordedAtDevice?: Date,
    now: Date = new Date(),
  ): Promise<DropoffResponseDto> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const ctx = await this.repository.findTripPassengerContext(tripPassengerId, client);
      if (!ctx) {
        throw new TripPassengerNotFoundError(tripPassengerId);
      }
      if (
        ctx.status !== 'ONBOARD' &&
        ctx.status !== 'WAITING_DROPOFF' &&
        ctx.status !== 'DROPPED_OFF'
      ) {
        throw new BoardingDomainError(
          `Passenger must be ONBOARD before dropoff confirmation (current: ${ctx.status})`,
        );
      }

      let dropoff = await this.repository.findDropoffByPassenger(tripPassengerId, client);
      if (!dropoff) {
        dropoff = Dropoff.initialize({ tenantId, tripPassengerId, now });
      }

      const actorUuid = toUuidOrNull(actorId) ?? undefined;
      if (actorType === 'DRIVER') {
        dropoff.confirmByDriver(actorUuid, now);
      } else {
        dropoff.confirmByPassenger(actorUuid, now);
      }

      await this.repository.saveDropoff(dropoff, client);
      await this.repository.appendDropoffEvent(
        {
          id: randomUUID(),
          tenantId,
          dropoffId: dropoff.id,
          eventType:
            actorType === 'DRIVER' ? 'DRIVER_CONFIRMED_DROPOFF' : 'PASSENGER_CONFIRMED_DROPOFF',
          actorType,
          actorId: actorUuid,
          recordedAtDevice,
          receivedAtServer: now,
          metadata: { resultingState: dropoff.state },
        },
        client,
      );

      // Libera assento somente após VALIDATED_DROPOFF
      if (dropoff.isValidated()) {
        await this.repository.updateTripPassengerStatus(tripPassengerId, 'DROPPED_OFF', client);
      }

      await this.outboxRepository.append(client, {
        eventId: randomUUID(),
        tenantId,
        aggregateType: 'Dropoff',
        aggregateId: dropoff.id,
        aggregateVersion: dropoff.version,
        schemaVersion: 1,
        occurredAt: now,
        eventType: dropoff.isValidated() ? 'DropoffValidated' : 'DropoffConfirmationRecorded',
        payload: toIntegrationPayload({
          dropoffId: dropoff.id,
          tripId: ctx.tripId,
          tripPassengerId,
          actorType,
          state: dropoff.state,
        }),
      });

      return this.toDropoffDto(dropoff);
    });
  }

  private toBoardingDto(b: Boarding): BoardingResponseDto {
    return {
      id: b.id,
      tripPassengerId: b.tripPassengerId,
      state: b.state,
      driverConfirmedAt: b.driverConfirmedAt?.toISOString(),
      passengerConfirmedAt: b.passengerConfirmedAt?.toISOString(),
      adminExceptionAt: b.adminExceptionAt?.toISOString(),
      adminExceptionReason: b.adminExceptionReason,
      validatedAt: b.validatedAt?.toISOString(),
      version: b.version,
    };
  }

  private toDropoffDto(d: Dropoff): DropoffResponseDto {
    return {
      id: d.id,
      tripPassengerId: d.tripPassengerId,
      state: d.state,
      driverConfirmedAt: d.driverConfirmedAt?.toISOString(),
      passengerConfirmedAt: d.passengerConfirmedAt?.toISOString(),
      validatedAt: d.validatedAt?.toISOString(),
      version: d.version,
    };
  }

  private toPickupWaitDto(w: PickupWait): PickupWaitResponseDto {
    return {
      id: w.id,
      tripPassengerId: w.tripPassengerId,
      vehicleArrivedAt: w.vehicleArrivedAt.toISOString(),
      toleranceEndsAt: w.toleranceEndsAt.toISOString(),
      toleranceSeconds: w.toleranceSeconds,
      closedAt: w.closedAt?.toISOString(),
      result: w.result,
    };
  }
}
