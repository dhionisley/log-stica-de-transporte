import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { POSTGRES_POOL } from '../../../common/database/database.module';
import { PostgresOutboxRepository } from '../../outbox/infrastructure/postgres-outbox.repository';
import { OperationalAlert } from '../domain/operational-alert.entity';
import {
  OPERATIONS_CENTER_REPOSITORY_TOKEN,
  type IOperationsCenterRepository,
} from '../domain/operations-center.repository';
import {
  type OperationalAlertSeverity,
  type OperationalAlertStatus,
  type OperationalAlertType,
  OperationsCenterDomainError,
} from '../domain/operations-center.types';

export interface OperationalAlertDto {
  id: string;
  tenantId: string;
  tripId?: string;
  vehicleId?: string;
  alertType: OperationalAlertType;
  severity: OperationalAlertSeverity;
  status: OperationalAlertStatus;
  detectedAt: string;
  acknowledgedAt?: string;
  resolvedAt?: string;
  resolutionNote?: string;
  evidence: Record<string, unknown>;
  version: number;
}

function toUuidOrNull(val?: string | null): string | null {
  if (!val) return null;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val) ? val : null;
}

@Injectable()
export class OperationsCenterService {
  constructor(
    @Inject(POSTGRES_POOL)
    private readonly pool: Pool,
    @Inject(OPERATIONS_CENTER_REPOSITORY_TOKEN)
    private readonly repository: IOperationsCenterRepository,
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

  async getOverview(tenantId: string) {
    return this.withTenantTransaction(tenantId, (client) => this.repository.getOverview(client));
  }

  async listActiveTrips(tenantId: string) {
    return this.withTenantTransaction(tenantId, (client) =>
      this.repository.listActiveTrips(client),
    );
  }

  async listFleetMap(tenantId: string) {
    return this.withTenantTransaction(tenantId, (client) => this.repository.listFleetMap(client));
  }

  async getTripContext(tenantId: string, tripId: string) {
    return this.withTenantTransaction(tenantId, async (client) => {
      const ctx = await this.repository.getTripContext(tripId, client);
      if (!ctx) {
        throw new OperationsCenterDomainError(`Trip not found: ${tripId}`, 'TRIP_NOT_FOUND');
      }
      return ctx;
    });
  }

  async listAlerts(tenantId: string, status?: OperationalAlertStatus): Promise<OperationalAlertDto[]> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const items = await this.repository.listAlerts(status, 100, client);
      return items.map((a) => this.toAlertDto(a));
    });
  }

  async openAlert(
    tenantId: string,
    input: {
      tripId?: string;
      vehicleId?: string;
      alertType: OperationalAlertType;
      severity: OperationalAlertSeverity;
      evidence?: Record<string, unknown>;
    },
    actorId = 'system',
    now: Date = new Date(),
  ): Promise<OperationalAlertDto> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const alert = OperationalAlert.open({
        tenantId,
        tripId: input.tripId,
        vehicleId: input.vehicleId,
        alertType: input.alertType,
        severity: input.severity,
        evidence: input.evidence,
        now,
      });

      await this.repository.saveAlert(alert, client);

      await this.outboxRepository.append(client, {
        eventId: randomUUID(),
        tenantId,
        aggregateType: 'OperationalAlert',
        aggregateId: alert.id,
        aggregateVersion: alert.version,
        schemaVersion: 1,
        occurredAt: now,
        eventType: 'OperationalAlertOpened',
        payload: {
          alertId: alert.id,
          alertType: alert.alertType,
          severity: alert.severity,
          tripId: alert.tripId ?? null,
          vehicleId: alert.vehicleId ?? null,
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
          'OPERATIONAL_ALERT_OPENED',
          'OperationalAlert',
          alert.id,
          JSON.stringify({ alertType: alert.alertType, severity: alert.severity, status: alert.status }),
        ],
      );

      return this.toAlertDto(alert);
    });
  }

  async acknowledgeAlert(
    tenantId: string,
    alertId: string,
    actorId = 'system',
    now: Date = new Date(),
  ): Promise<OperationalAlertDto> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const alert = await this.repository.findAlertById(alertId, client);
      if (!alert) {
        throw new OperationsCenterDomainError(`Alert not found: ${alertId}`, 'ALERT_NOT_FOUND');
      }

      const actorUuid = toUuidOrNull(actorId) ?? undefined;
      alert.acknowledge(actorUuid, now);
      await this.repository.saveAlert(alert, client);
      const saved = (await this.repository.findAlertById(alertId, client)) ?? alert;

      await this.outboxRepository.append(client, {
        eventId: randomUUID(),
        tenantId,
        aggregateType: 'OperationalAlert',
        aggregateId: saved.id,
        aggregateVersion: saved.version,
        schemaVersion: 1,
        occurredAt: now,
        eventType: 'OperationalAlertAcknowledged',
        payload: { alertId: saved.id, status: saved.status },
      });

      await client.query(
        `INSERT INTO audit.audit_records (
           tenant_id, actor_type, actor_id, action, resource_type, resource_id, after_state
         ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
        [
          tenantId,
          actorUuid ? 'USER' : 'SYSTEM',
          actorUuid ?? null,
          'OPERATIONAL_ALERT_ACKNOWLEDGED',
          'OperationalAlert',
          saved.id,
          JSON.stringify({ status: saved.status }),
        ],
      );

      return this.toAlertDto(saved);
    });
  }

  async resolveAlert(
    tenantId: string,
    alertId: string,
    resolutionNote: string,
    actorId = 'system',
    now: Date = new Date(),
  ): Promise<OperationalAlertDto> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const alert = await this.repository.findAlertById(alertId, client);
      if (!alert) {
        throw new OperationsCenterDomainError(`Alert not found: ${alertId}`, 'ALERT_NOT_FOUND');
      }

      const actorUuid = toUuidOrNull(actorId) ?? undefined;
      alert.resolve(resolutionNote, actorUuid, now);
      await this.repository.saveAlert(alert, client);
      const saved = (await this.repository.findAlertById(alertId, client)) ?? alert;

      await this.outboxRepository.append(client, {
        eventId: randomUUID(),
        tenantId,
        aggregateType: 'OperationalAlert',
        aggregateId: saved.id,
        aggregateVersion: saved.version,
        schemaVersion: 1,
        occurredAt: now,
        eventType: 'OperationalAlertResolved',
        payload: {
          alertId: saved.id,
          status: saved.status,
          resolutionNote: saved.resolutionNote ?? null,
        },
      });

      await client.query(
        `INSERT INTO audit.audit_records (
           tenant_id, actor_type, actor_id, action, resource_type, resource_id, after_state
         ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
        [
          tenantId,
          actorUuid ? 'USER' : 'SYSTEM',
          actorUuid ?? null,
          'OPERATIONAL_ALERT_RESOLVED',
          'OperationalAlert',
          saved.id,
          JSON.stringify({ status: saved.status, resolutionNote: saved.resolutionNote }),
        ],
      );

      return this.toAlertDto(saved);
    });
  }

  async configureAndPurgePositions(
    tenantId: string,
    retentionDays: number,
    actorId = 'system',
    now: Date = new Date(),
  ): Promise<{ tenantId: string; retentionDays: number; purgedCount: number; cutoffDate: string }> {
    if (!Number.isInteger(retentionDays) || retentionDays < 1 || retentionDays > 3650) {
      throw new OperationsCenterDomainError(
        'retentionDays must be an integer between 1 and 3650',
        'INVALID_RETENTION_POLICY',
      );
    }

    return this.withTenantTransaction(tenantId, async (client) => {
      await this.repository.upsertRetentionPolicy(tenantId, retentionDays, now, client);
      const cutoffDate = new Date(now.getTime() - retentionDays * 24 * 60 * 60 * 1000);
      const purgedCount = await this.repository.purgeExpiredPositions(
        tenantId,
        cutoffDate,
        now,
        client,
      );

      const actorUuid = toUuidOrNull(actorId);
      await client.query(
        `INSERT INTO audit.audit_records (
           tenant_id, actor_type, actor_id, action, resource_type, resource_id, after_state
         ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
        [
          tenantId,
          actorUuid ? 'USER' : 'SYSTEM',
          actorUuid,
          'TRACKING_POSITIONS_PURGED',
          'RetentionPolicy',
          tenantId,
          JSON.stringify({ retentionDays, purgedCount, cutoffDate: cutoffDate.toISOString() }),
        ],
      );

      return {
        tenantId,
        retentionDays,
        purgedCount,
        cutoffDate: cutoffDate.toISOString(),
      };
    });
  }

  private toAlertDto(a: OperationalAlert): OperationalAlertDto {
    return {
      id: a.id,
      tenantId: a.tenantId,
      tripId: a.tripId,
      vehicleId: a.vehicleId,
      alertType: a.alertType,
      severity: a.severity,
      status: a.status,
      detectedAt: a.detectedAt.toISOString(),
      acknowledgedAt: a.acknowledgedAt?.toISOString(),
      resolvedAt: a.resolvedAt?.toISOString(),
      resolutionNote: a.resolutionNote,
      evidence: a.evidence,
      version: a.version,
    };
  }
}
