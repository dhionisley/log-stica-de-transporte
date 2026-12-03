import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { POSTGRES_POOL } from '../../../common/database/database.module';
import { BoardingManagementService, TripPassengerNotFoundError } from '../../boarding/application/boarding-management.service';
import { BoardingDomainError } from '../../boarding/domain/boarding.types';
import { evaluateDeviceClock } from '../domain/clock-anomaly';
import { encodeSyncCursor, parseSyncCursor } from '../domain/sync-cursor';
import {
  MOBILE_SYNC_REPOSITORY_TOKEN,
  type IMobileSyncRepository,
  type MobileDeviceRecord,
} from '../domain/mobile-sync.repository';
import {
  type DriverOperationPackage,
  type MobileCommandResult,
  type MobileLocalCommandInput,
  type MobilePlatform,
  type MobileSyncBatchResponse,
  type MobileSyncResultStatus,
  type PassengerOperationPackage,
  MobileSyncDomainError,
} from '../domain/mobile-sync.types';

export const MAX_SYNC_BATCH_SIZE = 100;

function toUuidOrUndefined(val?: string | null): string | undefined {
  if (!val) return undefined;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val)
    ? val
    : undefined;
}

@Injectable()
export class MobileSyncService {
  constructor(
    @Inject(POSTGRES_POOL)
    private readonly pool: Pool,
    @Inject(MOBILE_SYNC_REPOSITORY_TOKEN)
    private readonly repository: IMobileSyncRepository,
    private readonly boardingService: BoardingManagementService,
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

  async registerDevice(
    tenantId: string,
    input: {
      userId?: string;
      platform: MobilePlatform;
      appVersion: string;
      devicePublicId: string;
    },
    now: Date = new Date(),
  ): Promise<MobileDeviceRecord> {
    return this.withTenantTransaction(tenantId, async (client) => {
      return this.repository.upsertDevice(
        {
          tenantId,
          userId: toUuidOrUndefined(input.userId),
          platform: input.platform,
          appVersion: input.appVersion,
          devicePublicId: input.devicePublicId,
          now,
        },
        client,
      );
    });
  }

  async getDriverActiveOperation(
    tenantId: string,
    driverId: string,
    now: Date = new Date(),
  ): Promise<DriverOperationPackage> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const cursor = encodeSyncCursor(now);
      return this.repository.loadDriverOperationPackage(tenantId, driverId, cursor, now, client);
    });
  }

  async getPassengerCurrentOperation(
    tenantId: string,
    employeeId: string,
    now: Date = new Date(),
  ): Promise<PassengerOperationPackage> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const cursor = encodeSyncCursor(now);
      return this.repository.loadPassengerOperationPackage(
        tenantId,
        employeeId,
        cursor,
        now,
        client,
      );
    });
  }

  async syncBatch(
    tenantId: string,
    input: {
      deviceId?: string;
      actorId?: string;
      commands: MobileLocalCommandInput[];
      lastServerCursor?: string;
    },
    now: Date = new Date(),
  ): Promise<MobileSyncBatchResponse> {
    if (input.commands.length > MAX_SYNC_BATCH_SIZE) {
      throw new MobileSyncDomainError(
        `Sync batch exceeds maximum size of ${MAX_SYNC_BATCH_SIZE}`,
        'SYNC_BATCH_TOO_LARGE',
      );
    }

    const parsedCursor = parseSyncCursor(input.lastServerCursor, now);
    const fullResyncRequired = !parsedCursor.valid || parsedCursor.expired;

    const results: MobileCommandResult[] = [];
    for (const cmd of input.commands) {
      const res = await this.processSingleCommand(
        tenantId,
        cmd,
        toUuidOrUndefined(input.deviceId),
        toUuidOrUndefined(input.actorId),
        now,
      );
      results.push(res);
    }

    const changes = await this.withTenantTransaction(tenantId, async (client) => {
      if (fullResyncRequired || !parsedCursor.since) {
        return [];
      }
      const rows = await this.repository.listServerChangesSince(
        tenantId,
        parsedCursor.since,
        100,
        client,
      );
      return rows.map((r) => ({
        eventId: r.eventId,
        eventType: r.eventType,
        aggregateType: r.aggregateType,
        aggregateId: r.aggregateId,
        aggregateVersion: r.aggregateVersion,
        occurredAt: r.occurredAt.toISOString(),
        payload: r.payload,
      }));
    });

    return {
      results,
      changes,
      nextServerCursor: encodeSyncCursor(now),
      fullResyncRequired,
      serverTime: now.toISOString(),
    };
  }

  private async processSingleCommand(
    tenantId: string,
    cmd: MobileLocalCommandInput,
    deviceId: string | undefined,
    actorId: string | undefined,
    serverNow: Date,
  ): Promise<MobileCommandResult> {
    // 1. Deduplicação idempotente por (tenant_id, client_event_id)
    const existing = await this.withTenantTransaction(tenantId, async (client) => {
      return this.repository.findCommandByClientEventId(tenantId, cmd.clientEventId, client);
    });

    if (existing) {
      return {
        clientEventId: existing.clientEventId,
        status: 'ALREADY_APPLIED',
        clockAnomaly: existing.clockAnomaly,
        serverVersion:
          typeof existing.resolution.serverVersion === 'number'
            ? existing.resolution.serverVersion
            : undefined,
        resolution: existing.resolution,
      };
    }

    const clock = evaluateDeviceClock(cmd.deviceRecordedAt, serverNow);
    const payload = cmd.payload ?? {};

    let status: MobileSyncResultStatus = clock.isLateEvent ? 'ACCEPTED_LATE' : 'APPLIED';
    let serverVersion: number | undefined;
    let errorCode: string | undefined;
    let message: string | undefined;
    let resolution: Record<string, unknown> = {};

    try {
      const execResult = await this.executeDomainCommand(
        tenantId,
        cmd,
        actorId ?? 'system',
        serverNow,
      );
      serverVersion = execResult.serverVersion;
      resolution = { ...execResult.resolution, serverVersion };
    } catch (err) {
      if (err instanceof BoardingDomainError) {
        if (err.code === 'OPTIMISTIC_LOCK_CONFLICT') {
          status = 'CONFLICT';
        } else {
          status = 'REJECTED';
        }
        errorCode = err.code;
        message = err.message;
        resolution = { errorCode: err.code, message: err.message };
      } else if (err instanceof TripPassengerNotFoundError) {
        status = 'REJECTED';
        errorCode = 'RESOURCE_NOT_FOUND';
        message = err.message;
        resolution = { errorCode, message };
      } else {
        status = 'CONFLICT';
        errorCode = 'SEMANTIC_CONFLICT';
        message = err instanceof Error ? err.message : 'Unexpected sync error';
        resolution = { errorCode, message };
      }
    }

    await this.withTenantTransaction(tenantId, async (client) => {
      await this.repository.saveCommand(
        {
          id: randomUUID(),
          tenantId,
          clientEventId: cmd.clientEventId,
          deviceId,
          actorId,
          aggregateType: cmd.aggregateType,
          aggregateId: cmd.aggregateId,
          knownVersion: cmd.knownVersion,
          deviceRecordedAt: cmd.deviceRecordedAt,
          serverReceivedAt: serverNow,
          commandType: cmd.commandType,
          payload,
          status,
          clockAnomaly: clock.clockAnomaly,
          resolution,
        },
        client,
      );
    });

    return {
      clientEventId: cmd.clientEventId,
      status,
      clockAnomaly: clock.clockAnomaly,
      serverVersion,
      errorCode,
      message,
      resolution,
    };
  }

  private async executeDomainCommand(
    tenantId: string,
    cmd: MobileLocalCommandInput,
    actorId: string,
    serverNow: Date,
  ): Promise<{ serverVersion?: number; resolution: Record<string, unknown> }> {
    const payload = cmd.payload ?? {};

    switch (cmd.commandType) {
      case 'ConfirmDriverBoarding': {
        const res = await this.boardingService.confirmBoarding(
          tenantId,
          cmd.aggregateId,
          'DRIVER',
          actorId,
          cmd.deviceRecordedAt,
          serverNow,
        );
        return { serverVersion: res.version, resolution: { state: res.state, boardingId: res.id } };
      }
      case 'ConfirmPassengerBoarding': {
        const res = await this.boardingService.confirmBoarding(
          tenantId,
          cmd.aggregateId,
          'PASSENGER',
          actorId,
          cmd.deviceRecordedAt,
          serverNow,
        );
        return { serverVersion: res.version, resolution: { state: res.state, boardingId: res.id } };
      }
      case 'ConfirmDriverDropoff': {
        const res = await this.boardingService.confirmDropoff(
          tenantId,
          cmd.aggregateId,
          'DRIVER',
          actorId,
          cmd.deviceRecordedAt,
          serverNow,
        );
        return { serverVersion: res.version, resolution: { state: res.state, dropoffId: res.id } };
      }
      case 'ConfirmPassengerDropoff': {
        const res = await this.boardingService.confirmDropoff(
          tenantId,
          cmd.aggregateId,
          'PASSENGER',
          actorId,
          cmd.deviceRecordedAt,
          serverNow,
        );
        return { serverVersion: res.version, resolution: { state: res.state, dropoffId: res.id } };
      }
      case 'StartPickupWait': {
        const res = await this.boardingService.startPickupWait(
          tenantId,
          cmd.aggregateId,
          cmd.deviceRecordedAt,
        );
        return { serverVersion: 1, resolution: { waitId: res.id, result: res.result } };
      }
      case 'CloseNoShow': {
        const effectiveAt =
          typeof payload.closedAt === 'string' ? new Date(payload.closedAt) : cmd.deviceRecordedAt;
        const res = await this.boardingService.closePickupWaitAsNoShow(
          tenantId,
          cmd.aggregateId,
          actorId,
          effectiveAt,
        );
        return { serverVersion: 2, resolution: { waitId: res.id, result: res.result } };
      }
      case 'CancelPassenger': {
        const reason =
          typeof payload.reason === 'string' && payload.reason.trim().length > 0
            ? payload.reason
            : 'Cancelamento offline pelo passageiro';
        const res = await this.boardingService.cancelPassenger(
          tenantId,
          cmd.aggregateId,
          reason,
          false,
          actorId,
          cmd.deviceRecordedAt,
        );
        return {
          serverVersion: 1,
          resolution: { cancellationId: res.id, status: res.status },
        };
      }
    }
  }
}
