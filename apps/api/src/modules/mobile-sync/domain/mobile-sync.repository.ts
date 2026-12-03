import type { PoolClient } from 'pg';
import type {
  DriverOperationPackage,
  MobileCommandType,
  MobileDeviceStatus,
  MobilePlatform,
  MobileSyncResultStatus,
  PassengerOperationPackage,
} from './mobile-sync.types';

export const MOBILE_SYNC_REPOSITORY_TOKEN = 'MOBILE_SYNC_REPOSITORY';

export interface MobileDeviceRecord {
  id: string;
  tenantId: string;
  userId?: string;
  platform: MobilePlatform;
  appVersion: string;
  devicePublicId: string;
  status: MobileDeviceStatus;
  lastSeenAt: Date;
}

export interface PersistedMobileCommand {
  id: string;
  tenantId: string;
  clientEventId: string;
  deviceId?: string;
  actorId?: string;
  aggregateType: string;
  aggregateId: string;
  knownVersion?: number;
  deviceRecordedAt: Date;
  serverReceivedAt: Date;
  commandType: MobileCommandType;
  payload: Record<string, unknown>;
  status: MobileSyncResultStatus;
  clockAnomaly: boolean;
  resolution: Record<string, unknown>;
}

export interface ServerChangeRecord {
  eventId: string;
  eventType: string;
  aggregateType: string;
  aggregateId: string;
  aggregateVersion: number;
  occurredAt: Date;
  payload: Record<string, unknown>;
}

export interface IMobileSyncRepository {
  upsertDevice(
    input: {
      tenantId: string;
      userId?: string;
      platform: MobilePlatform;
      appVersion: string;
      devicePublicId: string;
      now: Date;
    },
    client?: PoolClient,
  ): Promise<MobileDeviceRecord>;

  findCommandByClientEventId(
    tenantId: string,
    clientEventId: string,
    client?: PoolClient,
  ): Promise<PersistedMobileCommand | null>;

  saveCommand(record: PersistedMobileCommand, client?: PoolClient): Promise<void>;

  listServerChangesSince(
    tenantId: string,
    since: Date,
    limit: number,
    client?: PoolClient,
  ): Promise<ServerChangeRecord[]>;

  loadDriverOperationPackage(
    tenantId: string,
    driverId: string,
    syncCursor: string,
    generatedAt: Date,
    client?: PoolClient,
  ): Promise<DriverOperationPackage>;

  loadPassengerOperationPackage(
    tenantId: string,
    employeeId: string,
    syncCursor: string,
    generatedAt: Date,
    client?: PoolClient,
  ): Promise<PassengerOperationPackage>;
}
