import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { POSTGRES_POOL } from '../../../common/database/database.module';
import { PostgresOutboxRepository } from '../../outbox/infrastructure/postgres-outbox.repository';
import {
  classifyDocumentExpiry,
  computeFleetCostProjection,
  isOdometerRegression,
} from '../domain/fleet-cost-and-compliance.policy';
import {
  FLEET_LIFECYCLE_REPOSITORY_TOKEN,
  type IFleetLifecycleRepository,
  type MaintenanceEventRecord,
  type MaintenancePlanRecord,
  type RefuelingRecord,
} from '../domain/fleet-lifecycle.repository';
import { FleetOperationsDomainError } from '../domain/fleet-operations.types';

function toUuidOrNull(val?: string | null): string | null {
  if (!val) return null;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val) ? val : null;
}

@Injectable()
export class FleetLifecycleService {
  constructor(
    @Inject(POSTGRES_POOL)
    private readonly pool: Pool,
    @Inject(FLEET_LIFECYCLE_REPOSITORY_TOKEN)
    private readonly repository: IFleetLifecycleRepository,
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

  async recordRefueling(
    tenantId: string,
    vehicleId: string,
    input: {
      driverId: string;
      liters: string;
      totalAmount: string;
      currencyCode?: string;
      odometer: number;
      supplierName?: string;
      latitude?: number;
      longitude?: number;
      occurredAt?: Date;
    },
    actorId = 'system',
    now: Date = new Date(),
  ): Promise<RefuelingRecord> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const currentOdo = await this.repository.getVehicleOdometer(vehicleId, client);
      if (currentOdo === null) {
        throw new FleetOperationsDomainError(`Vehicle not found: ${vehicleId}`, 'VEHICLE_NOT_FOUND');
      }

      const anomaly = isOdometerRegression(currentOdo, input.odometer);
      const record: RefuelingRecord = {
        id: randomUUID(),
        tenantId,
        vehicleId,
        driverId: input.driverId,
        occurredAt: input.occurredAt ?? now,
        liters: input.liters,
        totalAmount: input.totalAmount,
        currencyCode: input.currencyCode ?? 'BRL',
        odometer: input.odometer,
        odometerAnomaly: anomaly,
        supplierName: input.supplierName,
        status: anomaly ? 'FLAGGED' : 'PENDING_REVIEW',
        version: 1,
      };

      await this.repository.insertRefueling(record, input.latitude, input.longitude, client);
      if (!anomaly) {
        await this.repository.updateVehicleOdometer(vehicleId, input.odometer, client);
      }

      await this.outboxRepository.append(client, {
        eventId: randomUUID(),
        tenantId,
        aggregateType: 'Refueling',
        aggregateId: record.id,
        aggregateVersion: 1,
        schemaVersion: 1,
        occurredAt: now,
        eventType: anomaly ? 'RefuelingOdometerAnomalyDetected' : 'RefuelingRecorded',
        payload: {
          refuelingId: record.id,
          vehicleId,
          liters: record.liters,
          totalAmount: record.totalAmount,
          odometerAnomaly: anomaly,
        },
      });

      const actorUuid = toUuidOrNull(actorId);
      await client.query(
        `INSERT INTO audit.audit_records (
           tenant_id, actor_type, actor_id, action, resource_type, resource_id, after_state
         ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
        [
          tenantId,
          actorUuid ? 'USER' : 'DRIVER',
          actorUuid,
          'REFUELING_RECORDED',
          'Refueling',
          record.id,
          JSON.stringify({ vehicleId, liters: record.liters, totalAmount: record.totalAmount, anomaly }),
        ],
      );

      return record;
    });
  }

  async listRefuelings(tenantId: string, vehicleId: string): Promise<RefuelingRecord[]> {
    return this.withTenantTransaction(tenantId, (client) =>
      this.repository.listRefuelingsByVehicle(vehicleId, client),
    );
  }

  async reviewRefueling(
    tenantId: string,
    refuelingId: string,
    status: 'APPROVED' | 'FLAGGED' | 'REJECTED',
    actorId = 'system',
    now: Date = new Date(),
  ): Promise<RefuelingRecord> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const updated = await this.repository.reviewRefueling(
        refuelingId,
        status,
        toUuidOrNull(actorId),
        now,
        client,
      );
      if (!updated) {
        throw new FleetOperationsDomainError(`Refueling not found: ${refuelingId}`, 'REFUELING_NOT_FOUND');
      }
      return updated;
    });
  }

  async createMaintenancePlan(
    tenantId: string,
    vehicleId: string,
    input: {
      name: string;
      mileageInterval?: number;
      timeIntervalDays?: number;
      warningThresholds?: Record<string, unknown>;
      criticalThreshold?: Record<string, unknown>;
    },
  ): Promise<MaintenancePlanRecord> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const plan: MaintenancePlanRecord = {
        id: randomUUID(),
        tenantId,
        vehicleId,
        name: input.name.trim(),
        mileageInterval: input.mileageInterval,
        timeIntervalDays: input.timeIntervalDays,
        warningThresholds: input.warningThresholds ?? {},
        criticalThreshold: input.criticalThreshold ?? {},
        status: 'ACTIVE',
        version: 1,
      };
      await this.repository.insertMaintenancePlan(plan, client);
      return plan;
    });
  }

  async createMaintenanceEvent(
    tenantId: string,
    input: {
      vehicleId: string;
      maintenancePlanId?: string;
      eventType: 'PREVENTIVE' | 'CORRECTIVE';
      scheduledAt?: Date;
      putVehicleInMaintenance?: boolean;
      notes?: string;
      currencyCode?: string;
    },
  ): Promise<MaintenanceEventRecord> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const event: MaintenanceEventRecord = {
        id: randomUUID(),
        tenantId,
        vehicleId: input.vehicleId,
        maintenancePlanId: input.maintenancePlanId,
        eventType: input.eventType,
        scheduledAt: input.scheduledAt,
        status: input.putVehicleInMaintenance ? 'IN_PROGRESS' : 'SCHEDULED',
        costAmount: '0.0000',
        currencyCode: input.currencyCode ?? 'BRL',
        notes: input.notes,
        version: 1,
      };
      await this.repository.insertMaintenanceEvent(event, client);
      if (input.putVehicleInMaintenance) {
        await this.repository.setVehicleOperationalStatus(input.vehicleId, 'IN_MAINTENANCE', client);
      }
      return event;
    });
  }

  async completeMaintenanceEvent(
    tenantId: string,
    eventId: string,
    input: {
      odometer?: number;
      costAmount: string;
      notes?: string;
      releaseVehicleToAvailable?: boolean;
    },
    now: Date = new Date(),
  ): Promise<MaintenanceEventRecord> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const completed = await this.repository.completeMaintenanceEvent(
        eventId,
        now,
        input.odometer,
        input.costAmount,
        input.notes,
        client,
      );
      if (!completed) {
        throw new FleetOperationsDomainError(
          `Maintenance event not found: ${eventId}`,
          'MAINTENANCE_EVENT_NOT_FOUND',
        );
      }
      if (input.odometer !== undefined) {
        await this.repository.updateVehicleOdometer(completed.vehicleId, input.odometer, client);
      }
      if (input.releaseVehicleToAvailable) {
        await this.repository.setVehicleOperationalStatus(completed.vehicleId, 'AVAILABLE', client);
      }
      return completed;
    });
  }

  async getVehicleMaintenanceAndCosts(tenantId: string, vehicleId: string) {
    return this.withTenantTransaction(tenantId, async (client) => {
      const [plans, events, refuelings] = await Promise.all([
        this.repository.listMaintenancePlans(vehicleId, client),
        this.repository.listMaintenanceEventsByVehicle(vehicleId, client),
        this.repository.listRefuelingsByVehicle(vehicleId, client),
      ]);

      const validRefuelings = refuelings.filter((r) => r.status !== 'REJECTED');
      const completedMaintenance = events.filter((e) => e.status === 'COMPLETED');

      const costProjection = computeFleetCostProjection({
        currencyCode: 'BRL',
        refuelingAmounts: validRefuelings.map((r) => r.totalAmount),
        refuelingLiters: validRefuelings.map((r) => r.liters),
        maintenanceAmounts: completedMaintenance.map((m) => m.costAmount),
      });

      return {
        vehicleId,
        plans,
        events,
        costProjection,
      };
    });
  }

  async configureDocumentAlertPolicy(
    tenantId: string,
    input: {
      documentScope: 'VEHICLE' | 'DRIVER';
      documentType: string;
      daysBefore: number[];
      autoBlockOnExpiry: boolean;
    },
    now: Date = new Date(),
  ) {
    return this.withTenantTransaction(tenantId, (client) =>
      this.repository.upsertDocumentAlertPolicy(tenantId, input, now, client),
    );
  }

  async evaluateDocumentExpiry(tenantId: string, now: Date = new Date()) {
    return this.withTenantTransaction(tenantId, async (client) => {
      const policies = await this.repository.listDocumentAlertPolicies(client);
      const vehicleDocs = await this.repository.listVehicleDocuments(client);

      const findings: Array<{
        documentId: string;
        vehicleId: string;
        documentType: string;
        state: 'VALID' | 'EXPIRING' | 'EXPIRED';
        daysRemaining?: number;
        vehicleBlocked: boolean;
        impactedFutureTripIds: string[];
      }> = [];

      for (const doc of vehicleDocs) {
        const policy = policies.find(
          (p) => p.documentScope === 'VEHICLE' && p.documentType === doc.documentType,
        );
        const thresholds = policy?.daysBefore ?? [30, 15, 7];
        const autoBlock = policy?.autoBlockOnExpiry ?? true;

        const evaluation = classifyDocumentExpiry(doc.expiresAt, now, thresholds);
        let vehicleBlocked = false;
        let impactedFutureTripIds: string[] = [];

        if (evaluation.state === 'EXPIRED') {
          await this.repository.markVehicleDocumentExpired(doc.id, client);
          if (autoBlock) {
            vehicleBlocked = true;
            await this.repository.setVehicleOperationalStatus(doc.vehicleId, 'OUT_OF_SERVICE', client);
            impactedFutureTripIds = await this.repository.findFutureActiveTripIdsByVehicle(
              doc.vehicleId,
              now,
              client,
            );

            await this.outboxRepository.append(client, {
              eventId: randomUUID(),
              tenantId,
              aggregateType: 'Vehicle',
              aggregateId: doc.vehicleId,
              aggregateVersion: 1,
              schemaVersion: 1,
              occurredAt: now,
              eventType: 'VehicleDocumentExpiredBlocked',
              payload: {
                vehicleId: doc.vehicleId,
                documentId: doc.id,
                documentType: doc.documentType,
                impactedFutureTripIds,
              },
            });
          }
        }

        findings.push({
          documentId: doc.id,
          vehicleId: doc.vehicleId,
          documentType: doc.documentType,
          state: evaluation.state,
          daysRemaining: evaluation.daysRemaining,
          vehicleBlocked,
          impactedFutureTripIds,
        });
      }

      return {
        evaluatedAt: now.toISOString(),
        totalDocuments: vehicleDocs.length,
        expiredCount: findings.filter((f) => f.state === 'EXPIRED').length,
        expiringCount: findings.filter((f) => f.state === 'EXPIRING').length,
        findings,
      };
    });
  }
}
