import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { POSTGRES_POOL } from '../../../common/database/database.module';
import { PostgresOutboxRepository } from '../../outbox/infrastructure/postgres-outbox.repository';
import { VehicleInspection } from '../domain/vehicle-inspection.entity';
import {
  VehicleHandover,
  detectHandoverDivergences,
  type HandoverRecordSnapshot,
} from '../domain/vehicle-handover.entity';
import {
  FLEET_OPERATIONS_REPOSITORY_TOKEN,
  type IFleetOperationsRepository,
  type PersistedHandoverDivergence,
} from '../domain/fleet-operations.repository';
import {
  type HandoverDamageItem,
  type HandoverStatus,
  type InspectionItemInput,
  type InspectionStatus,
  FleetOperationsDomainError,
} from '../domain/fleet-operations.types';

export interface InspectionResponseDto {
  id: string;
  vehicleId: string;
  inspectionWeek: string;
  driverId: string;
  odometer: number;
  status: InspectionStatus;
  items: InspectionItemInput[];
  vehicleBlocked: boolean;
  impactedFutureTripIds: string[];
  submittedAt: string;
  reviewedAt?: string;
  reviewNotes?: string;
  version: number;
}

export interface HandoverResponseDto {
  id: string;
  vehicleId: string;
  outgoingDriverId: string;
  incomingDriverId: string;
  status: HandoverStatus;
  openedAt: string;
  completedAt?: string;
  records: HandoverRecordSnapshot[];
  divergences: PersistedHandoverDivergence[];
  version: number;
}

function toUuidOrNull(val?: string | null): string | null {
  if (!val) return null;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val) ? val : null;
}

@Injectable()
export class FleetOperationsService {
  constructor(
    @Inject(POSTGRES_POOL)
    private readonly pool: Pool,
    @Inject(FLEET_OPERATIONS_REPOSITORY_TOKEN)
    private readonly repository: IFleetOperationsRepository,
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

  async submitWeeklyInspection(
    tenantId: string,
    vehicleId: string,
    input: {
      inspectionWeek: string;
      driverId: string;
      odometer: number;
      items: InspectionItemInput[];
    },
    actorId = 'system',
    now: Date = new Date(),
  ): Promise<InspectionResponseDto> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const inspection = VehicleInspection.submit({
        tenantId,
        vehicleId,
        inspectionWeek: input.inspectionWeek,
        driverId: input.driverId,
        odometer: input.odometer,
        items: input.items,
        now,
      });

      await this.repository.saveInspection(inspection, client);
      await this.repository.updateVehicleOdometerIfHigher(vehicleId, input.odometer, client);

      let vehicleBlocked = false;
      let impactedFutureTripIds: string[] = [];

      if (inspection.requiresVehicleBlock()) {
        vehicleBlocked = true;
        await this.repository.blockVehicleOperationalStatus(vehicleId, client);
        impactedFutureTripIds = await this.repository.findFutureActiveTripIdsByVehicle(
          vehicleId,
          now,
          client,
        );

        await this.outboxRepository.append(client, {
          eventId: randomUUID(),
          tenantId,
          aggregateType: 'Vehicle',
          aggregateId: vehicleId,
          aggregateVersion: 1,
          schemaVersion: 1,
          occurredAt: now,
          eventType: 'VehicleBlocked',
          payload: {
            vehicleId,
            inspectionId: inspection.id,
            reason: 'INSPECTION_FAILED_CRITICAL',
            impactedFutureTripIds,
          },
        });
      }

      await this.outboxRepository.append(client, {
        eventId: randomUUID(),
        tenantId,
        aggregateType: 'VehicleInspection',
        aggregateId: inspection.id,
        aggregateVersion: inspection.version,
        schemaVersion: 1,
        occurredAt: now,
        eventType: 'VehicleInspectionSubmitted',
        payload: {
          inspectionId: inspection.id,
          vehicleId,
          inspectionWeek: inspection.inspectionWeek,
          status: inspection.status,
          vehicleBlocked,
          impactedFutureTripIds,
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
          'VEHICLE_INSPECTION_SUBMITTED',
          'VehicleInspection',
          inspection.id,
          JSON.stringify({
            vehicleId,
            inspectionWeek: inspection.inspectionWeek,
            status: inspection.status,
            vehicleBlocked,
            impactedFutureTripIds,
          }),
        ],
      );

      return this.toInspectionDto(inspection, vehicleBlocked, impactedFutureTripIds);
    });
  }

  async reviewInspection(
    tenantId: string,
    inspectionId: string,
    decisionStatus: 'VALID' | 'VALID_WITH_FINDINGS' | 'FAILED_CRITICAL',
    notes?: string,
    actorId = 'system',
    now: Date = new Date(),
  ): Promise<InspectionResponseDto> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const inspection = await this.repository.findInspectionById(inspectionId, client);
      if (!inspection) {
        throw new FleetOperationsDomainError(
          `Inspection not found: ${inspectionId}`,
          'INSPECTION_NOT_FOUND',
        );
      }

      const actorUuid = toUuidOrNull(actorId) ?? undefined;
      inspection.review(decisionStatus, actorUuid, notes, now);
      await this.repository.saveInspection(inspection, client);
      const saved = (await this.repository.findInspectionById(inspectionId, client)) ?? inspection;

      let vehicleBlocked = false;
      let impactedFutureTripIds: string[] = [];
      if (saved.requiresVehicleBlock()) {
        vehicleBlocked = true;
        await this.repository.blockVehicleOperationalStatus(saved.vehicleId, client);
        impactedFutureTripIds = await this.repository.findFutureActiveTripIdsByVehicle(
          saved.vehicleId,
          now,
          client,
        );
      }

      await client.query(
        `INSERT INTO audit.audit_records (
           tenant_id, actor_type, actor_id, action, resource_type, resource_id, after_state
         ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
        [
          tenantId,
          actorUuid ? 'USER' : 'ADMIN',
          actorUuid ?? null,
          'VEHICLE_INSPECTION_REVIEWED',
          'VehicleInspection',
          saved.id,
          JSON.stringify({ status: saved.status, reviewNotes: saved.reviewNotes }),
        ],
      );

      return this.toInspectionDto(saved, vehicleBlocked, impactedFutureTripIds);
    });
  }

  async listVehicleInspections(tenantId: string, vehicleId: string): Promise<InspectionResponseDto[]> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const items = await this.repository.listInspectionsByVehicle(vehicleId, client);
      return items.map((i) => this.toInspectionDto(i, i.requiresVehicleBlock(), []));
    });
  }

  async openHandover(
    tenantId: string,
    vehicleId: string,
    input: { outgoingDriverId: string; incomingDriverId: string },
    actorId = 'system',
    now: Date = new Date(),
  ): Promise<HandoverResponseDto> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const handover = VehicleHandover.open({
        tenantId,
        vehicleId,
        outgoingDriverId: input.outgoingDriverId,
        incomingDriverId: input.incomingDriverId,
        now,
      });

      await this.repository.saveHandover(handover, client);

      const actorUuid = toUuidOrNull(actorId);
      await client.query(
        `INSERT INTO audit.audit_records (
           tenant_id, actor_type, actor_id, action, resource_type, resource_id, after_state
         ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
        [
          tenantId,
          actorUuid ? 'USER' : 'SYSTEM',
          actorUuid,
          'VEHICLE_HANDOVER_OPENED',
          'VehicleHandover',
          handover.id,
          JSON.stringify({ vehicleId, status: handover.status }),
        ],
      );

      return this.toHandoverDto(handover, [], []);
    });
  }

  async submitOutgoingHandoverRecord(
    tenantId: string,
    handoverId: string,
    input: {
      driverId: string;
      odometer: number;
      fuelLevel: number;
      damages?: HandoverDamageItem[];
    },
    now: Date = new Date(),
  ): Promise<HandoverResponseDto> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const handover = await this.repository.findHandoverById(handoverId, client);
      if (!handover) {
        throw new FleetOperationsDomainError(
          `Handover not found: ${handoverId}`,
          'HANDOVER_NOT_FOUND',
        );
      }

      handover.markOutgoingRecorded(input.driverId);

      const record: HandoverRecordSnapshot = {
        id: randomUUID(),
        recordType: 'OUTGOING',
        driverId: input.driverId,
        odometer: input.odometer,
        fuelLevel: input.fuelLevel,
        damages: input.damages ?? [],
        recordedAt: now,
      };

      await this.repository.insertHandoverRecord(tenantId, handover.id, record, client);
      await this.repository.saveHandover(handover, client);
      await this.repository.updateVehicleOdometerIfHigher(handover.vehicleId, input.odometer, client);

      const saved = (await this.repository.findHandoverById(handoverId, client)) ?? handover;
      const records = await this.repository.listHandoverRecords(handoverId, client);
      return this.toHandoverDto(saved, records, []);
    });
  }

  async submitIncomingHandoverRecord(
    tenantId: string,
    handoverId: string,
    input: {
      driverId: string;
      odometer: number;
      fuelLevel: number;
      damages?: HandoverDamageItem[];
    },
    now: Date = new Date(),
  ): Promise<HandoverResponseDto> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const handover = await this.repository.findHandoverById(handoverId, client);
      if (!handover) {
        throw new FleetOperationsDomainError(
          `Handover not found: ${handoverId}`,
          'HANDOVER_NOT_FOUND',
        );
      }

      const existingRecords = await this.repository.listHandoverRecords(handoverId, client);
      const outgoing = existingRecords.find((r) => r.recordType === 'OUTGOING');
      if (!outgoing) {
        throw new FleetOperationsDomainError(
          'Outgoing handover record not found',
          'INVALID_HANDOVER_STATE',
        );
      }

      const incoming: HandoverRecordSnapshot = {
        id: randomUUID(),
        recordType: 'INCOMING',
        driverId: input.driverId,
        odometer: input.odometer,
        fuelLevel: input.fuelLevel,
        damages: input.damages ?? [],
        recordedAt: now,
      };

      const detected = detectHandoverDivergences(outgoing, incoming);
      handover.completeWithComparison(input.driverId, detected.length, now);

      await this.repository.insertHandoverRecord(tenantId, handover.id, incoming, client);
      const persistedDivergences =
        detected.length > 0
          ? await this.repository.insertHandoverDivergences(
              tenantId,
              handover.id,
              detected,
              now,
              client,
            )
          : [];
      await this.repository.saveHandover(handover, client);
      await this.repository.updateVehicleOdometerIfHigher(handover.vehicleId, input.odometer, client);

      const saved = (await this.repository.findHandoverById(handoverId, client)) ?? handover;

      await this.outboxRepository.append(client, {
        eventId: randomUUID(),
        tenantId,
        aggregateType: 'VehicleHandover',
        aggregateId: saved.id,
        aggregateVersion: saved.version,
        schemaVersion: 1,
        occurredAt: now,
        eventType:
          persistedDivergences.length > 0
            ? 'VehicleHandoverCompletedWithDivergence'
            : 'VehicleHandoverCompleted',
        payload: {
          handoverId: saved.id,
          vehicleId: saved.vehicleId,
          status: saved.status,
          divergencesCount: persistedDivergences.length,
        },
      });

      const records = await this.repository.listHandoverRecords(handoverId, client);
      return this.toHandoverDto(saved, records, persistedDivergences);
    });
  }

  async getHandover(tenantId: string, handoverId: string): Promise<HandoverResponseDto> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const handover = await this.repository.findHandoverById(handoverId, client);
      if (!handover) {
        throw new FleetOperationsDomainError(
          `Handover not found: ${handoverId}`,
          'HANDOVER_NOT_FOUND',
        );
      }
      const records = await this.repository.listHandoverRecords(handoverId, client);
      const divergences = await this.repository.listHandoverDivergences(handoverId, client);
      return this.toHandoverDto(handover, records, divergences);
    });
  }

  private toInspectionDto(
    i: VehicleInspection,
    vehicleBlocked: boolean,
    impactedFutureTripIds: string[],
  ): InspectionResponseDto {
    return {
      id: i.id,
      vehicleId: i.vehicleId,
      inspectionWeek: i.inspectionWeek,
      driverId: i.driverId,
      odometer: i.odometer,
      status: i.status,
      items: i.items,
      vehicleBlocked,
      impactedFutureTripIds,
      submittedAt: i.submittedAt.toISOString(),
      reviewedAt: i.reviewedAt?.toISOString(),
      reviewNotes: i.reviewNotes,
      version: i.version,
    };
  }

  private toHandoverDto(
    h: VehicleHandover,
    records: HandoverRecordSnapshot[],
    divergences: PersistedHandoverDivergence[],
  ): HandoverResponseDto {
    return {
      id: h.id,
      vehicleId: h.vehicleId,
      outgoingDriverId: h.outgoingDriverId,
      incomingDriverId: h.incomingDriverId,
      status: h.status,
      openedAt: h.openedAt.toISOString(),
      completedAt: h.completedAt?.toISOString(),
      records,
      divergences,
      version: h.version,
    };
  }
}
