import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { POSTGRES_POOL } from '../../../common/database/database.module';
import { PostgresOutboxRepository } from '../../outbox/infrastructure/postgres-outbox.repository';
import {
  CLIENT_COMPANY_REPOSITORY_TOKEN,
  type IClientCompanyRepository,
} from '../../clients/domain/client-company.repository';
import {
  WORKFORCE_REPOSITORY_TOKEN,
  type IWorkforceRepository,
} from '../../workforce/domain/workforce.repository';
import {
  LOCATION_REPOSITORY_TOKEN,
  type ILocationRepository,
} from '../../locations/domain/location.repository';
import { TransportRequest } from '../domain/transport-request.entity';
import type { TransportRequestVersion } from '../domain/transport-request-version.entity';
import {
  type ITransportRequestRepository,
  type ListTransportRequestsFilter,
  TRANSPORT_REQUEST_REPOSITORY_TOKEN,
} from '../domain/transport-request.repository';
import {
  type RequestVersionChangeRecord,
  type RequestedPassengerInput,
  type TransportRequestStatus,
} from '../domain/transport-request.types';
import { toIntegrationPayload } from '../domain/transport-request.events';

export interface CreateTransportRequestDto {
  clientCompanyId: string;
  requestedPickupAt: Date | string;
  requestedArrivalAt?: Date | string;
  pickupLocationId?: string;
  destinationLocationId?: string;
  passengers: RequestedPassengerInput[];
}

export interface ReviseTransportRequestDto {
  requestedPickupAt: Date | string;
  requestedArrivalAt?: Date | string;
  pickupLocationId?: string;
  destinationLocationId?: string;
  passengers: RequestedPassengerInput[];
  changeSummary?: string;
}

export interface ConfirmTransportRequestDto {
  expectedVersionNo: number;
}

export interface RejectTransportRequestDto {
  expectedVersionNo: number;
  reason: string;
}

export interface CancelTransportRequestDto {
  reason?: string;
}

export interface RequestedPassengerResponseDto {
  id: string;
  employeeId: string;
  pickupLocationId?: string;
  destinationLocationId?: string;
  specialRequirements: Record<string, unknown>;
}

export interface RequestVersionChangeResponseDto {
  id: string;
  fieldPath: string;
  oldValue: unknown;
  newValue: unknown;
  createdAt: string;
}

export interface TransportRequestVersionResponseDto {
  id: string;
  transportRequestId: string;
  versionNo: number;
  requestedPickupAt: string;
  requestedArrivalAt?: string;
  pickupLocationId?: string;
  destinationLocationId?: string;
  changeSummary?: string;
  createdBy?: string;
  passengers: RequestedPassengerResponseDto[];
  changes: RequestVersionChangeResponseDto[];
  createdAt: string;
}

export interface TransportRequestResponseDto {
  id: string;
  tenantId: string;
  clientCompanyId: string;
  currentVersionNo: number;
  status: TransportRequestStatus;
  submittedBy?: string;
  submittedAt?: string;
  confirmedBy?: string;
  confirmedAt?: string;
  rejectedBy?: string;
  rejectedAt?: string;
  rejectionReason?: string;
  cancelledBy?: string;
  cancelledAt?: string;
  cancellationReason?: string;
  version: number;
  createdAt: string;
  updatedAt: string;
  currentVersion?: TransportRequestVersionResponseDto;
}

export class TransportRequestNotFoundError extends Error {
  constructor(id: string) {
    super(`Transport request not found: ${id}`);
    this.name = 'TransportRequestNotFoundError';
  }
}

export class TransportRequestVersionNotFoundError extends Error {
  constructor(requestId: string, versionNo: number) {
    super(`Version ${versionNo} not found for transport request ${requestId}`);
    this.name = 'TransportRequestVersionNotFoundError';
  }
}

export class TransportRequestReferenceNotFoundError extends Error {
  constructor(resource: string, id: string) {
    super(`${resource} not found in tenant: ${id}`);
    this.name = 'TransportRequestReferenceNotFoundError';
  }
}

function toUuidOrNull(val?: string | null): string | null {
  if (!val) return null;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val)
    ? val
    : null;
}

@Injectable()
export class TransportRequestManagementService {
  constructor(
    @Inject(POSTGRES_POOL)
    private readonly pool: Pool,
    @Inject(TRANSPORT_REQUEST_REPOSITORY_TOKEN)
    private readonly repository: ITransportRequestRepository,
    @Inject(CLIENT_COMPANY_REPOSITORY_TOKEN)
    private readonly clientCompanyRepository: IClientCompanyRepository,
    @Inject(WORKFORCE_REPOSITORY_TOKEN)
    private readonly workforceRepository: IWorkforceRepository,
    @Inject(LOCATION_REPOSITORY_TOKEN)
    private readonly locationRepository: ILocationRepository,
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

  private async validateLocationAndPassengerRefs(
    tenantId: string,
    pickupLocationId: string | undefined,
    destinationLocationId: string | undefined,
    passengers: RequestedPassengerInput[],
    client: PoolClient,
  ): Promise<void> {
    if (pickupLocationId) {
      const loc = await this.locationRepository.findById(pickupLocationId, client);
      if (!loc || loc.tenantId !== tenantId) {
        throw new TransportRequestReferenceNotFoundError('PickupLocation', pickupLocationId);
      }
    }

    if (destinationLocationId) {
      const loc = await this.locationRepository.findById(destinationLocationId, client);
      if (!loc || loc.tenantId !== tenantId) {
        throw new TransportRequestReferenceNotFoundError('DestinationLocation', destinationLocationId);
      }
    }

    for (const p of passengers) {
      const emp = await this.workforceRepository.findEmployeeById(p.employeeId, client);
      if (!emp || emp.tenantId !== tenantId) {
        throw new TransportRequestReferenceNotFoundError('Employee', p.employeeId);
      }
      if (p.pickupLocationId) {
        const loc = await this.locationRepository.findById(p.pickupLocationId, client);
        if (!loc || loc.tenantId !== tenantId) {
          throw new TransportRequestReferenceNotFoundError('PassengerPickupLocation', p.pickupLocationId);
        }
      }
      if (p.destinationLocationId) {
        const loc = await this.locationRepository.findById(p.destinationLocationId, client);
        if (!loc || loc.tenantId !== tenantId) {
          throw new TransportRequestReferenceNotFoundError('PassengerDestinationLocation', p.destinationLocationId);
        }
      }
    }
  }

  async create(
    tenantId: string,
    dto: CreateTransportRequestDto,
    actorId = 'system',
    scopedClientCompanyId?: string,
  ): Promise<TransportRequestResponseDto> {
    if (scopedClientCompanyId && dto.clientCompanyId !== scopedClientCompanyId) {
      throw new TransportRequestReferenceNotFoundError('ClientCompany', dto.clientCompanyId);
    }

    const requestedPickupAt =
      typeof dto.requestedPickupAt === 'string'
        ? new Date(dto.requestedPickupAt)
        : dto.requestedPickupAt;
    const requestedArrivalAt =
      dto.requestedArrivalAt !== undefined
        ? typeof dto.requestedArrivalAt === 'string'
          ? new Date(dto.requestedArrivalAt)
          : dto.requestedArrivalAt
        : undefined;

    return this.withTenantTransaction(tenantId, async (client) => {
      const company = await this.clientCompanyRepository.findById(dto.clientCompanyId, client);
      if (!company || company.tenantId !== tenantId) {
        throw new TransportRequestReferenceNotFoundError('ClientCompany', dto.clientCompanyId);
      }

      await this.validateLocationAndPassengerRefs(
        tenantId,
        dto.pickupLocationId,
        dto.destinationLocationId,
        dto.passengers,
        client,
      );

      const { request, initialVersion } = TransportRequest.create({
        tenantId,
        clientCompanyId: dto.clientCompanyId,
        requestedPickupAt,
        requestedArrivalAt,
        pickupLocationId: dto.pickupLocationId,
        destinationLocationId: dto.destinationLocationId,
        passengers: dto.passengers,
        createdBy: toUuidOrNull(actorId) ?? undefined,
      });

      await this.repository.saveRequest(request, client);
      await this.repository.saveVersion(initialVersion, client);

      await this.outboxRepository.append(client, {
        eventId: randomUUID(),
        tenantId,
        aggregateType: 'TransportRequest',
        aggregateId: request.id,
        aggregateVersion: request.version,
        schemaVersion: 1,
        occurredAt: new Date(),
        eventType: 'TransportRequestCreated',
        payload: toIntegrationPayload({
          id: request.id,
          clientCompanyId: request.clientCompanyId,
          versionNo: initialVersion.versionNo,
          passengerCount: initialVersion.passengers.length,
          requestedPickupAt: initialVersion.requestedPickupAt.toISOString(),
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
          'TRANSPORT_REQUEST_CREATED',
          'TransportRequest',
          request.id,
          JSON.stringify({
            clientCompanyId: request.clientCompanyId,
            currentVersionNo: request.currentVersionNo,
            status: request.status,
            passengerCount: initialVersion.passengers.length,
          }),
        ],
      );

      return this.toRequestDto(request, initialVersion);
    });
  }

  async submit(
    tenantId: string,
    requestId: string,
    actorId = 'system',
    scopedClientCompanyId?: string,
  ): Promise<TransportRequestResponseDto> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const request = await this.repository.findById(requestId, scopedClientCompanyId, client);
      if (!request) {
        throw new TransportRequestNotFoundError(requestId);
      }

      request.submit(toUuidOrNull(actorId) ?? undefined);
      await this.repository.saveRequest(request, client);

      await this.outboxRepository.append(client, {
        eventId: randomUUID(),
        tenantId,
        aggregateType: 'TransportRequest',
        aggregateId: request.id,
        aggregateVersion: request.version,
        schemaVersion: 1,
        occurredAt: new Date(),
        eventType: 'TransportRequestSubmitted',
        payload: toIntegrationPayload({
          id: request.id,
          clientCompanyId: request.clientCompanyId,
          currentVersionNo: request.currentVersionNo,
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
          'TRANSPORT_REQUEST_SUBMITTED',
          'TransportRequest',
          request.id,
          JSON.stringify({
            status: request.status,
            currentVersionNo: request.currentVersionNo,
          }),
        ],
      );

      const currentVersion = await this.repository.findVersion(
        request.id,
        request.currentVersionNo,
        client,
      );
      return this.toRequestDto(request, currentVersion ?? undefined);
    });
  }

  async revise(
    tenantId: string,
    requestId: string,
    dto: ReviseTransportRequestDto,
    actorId = 'system',
    scopedClientCompanyId?: string,
  ): Promise<TransportRequestResponseDto> {
    const requestedPickupAt =
      typeof dto.requestedPickupAt === 'string'
        ? new Date(dto.requestedPickupAt)
        : dto.requestedPickupAt;
    const requestedArrivalAt =
      dto.requestedArrivalAt !== undefined
        ? typeof dto.requestedArrivalAt === 'string'
          ? new Date(dto.requestedArrivalAt)
          : dto.requestedArrivalAt
        : undefined;

    return this.withTenantTransaction(tenantId, async (client) => {
      const request = await this.repository.findById(requestId, scopedClientCompanyId, client);
      if (!request) {
        throw new TransportRequestNotFoundError(requestId);
      }

      const previousVersion = await this.repository.findVersion(
        request.id,
        request.currentVersionNo,
        client,
      );
      if (!previousVersion) {
        throw new TransportRequestVersionNotFoundError(request.id, request.currentVersionNo);
      }

      await this.validateLocationAndPassengerRefs(
        tenantId,
        dto.pickupLocationId,
        dto.destinationLocationId,
        dto.passengers,
        client,
      );

      const newVersion = request.revise(previousVersion, {
        requestedPickupAt,
        requestedArrivalAt,
        pickupLocationId: dto.pickupLocationId,
        destinationLocationId: dto.destinationLocationId,
        passengers: dto.passengers,
        changeSummary: dto.changeSummary,
        revisedBy: toUuidOrNull(actorId) ?? undefined,
      });

      await this.repository.saveRequest(request, client);
      await this.repository.saveVersion(newVersion, client);

      await this.outboxRepository.append(client, {
        eventId: randomUUID(),
        tenantId,
        aggregateType: 'TransportRequest',
        aggregateId: request.id,
        aggregateVersion: request.version,
        schemaVersion: 1,
        occurredAt: new Date(),
        eventType: 'TransportRequestRevised',
        payload: toIntegrationPayload({
          id: request.id,
          clientCompanyId: request.clientCompanyId,
          previousVersionNo: previousVersion.versionNo,
          newVersionNo: newVersion.versionNo,
          changeCount: newVersion.changes.length,
          changeSummary: newVersion.changeSummary,
        }),
      });

      await client.query(
        `INSERT INTO audit.audit_records (
           tenant_id, actor_type, actor_id, action, resource_type, resource_id, before_state, after_state
         ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb)`,
        [
          tenantId,
          'USER',
          toUuidOrNull(actorId),
          'TRANSPORT_REQUEST_REVISED',
          'TransportRequest',
          request.id,
          JSON.stringify({ versionNo: previousVersion.versionNo }),
          JSON.stringify({
            versionNo: newVersion.versionNo,
            changeCount: newVersion.changes.length,
            changeSummary: newVersion.changeSummary,
          }),
        ],
      );

      return this.toRequestDto(request, newVersion);
    });
  }

  async confirm(
    tenantId: string,
    requestId: string,
    dto: ConfirmTransportRequestDto,
    actorId = 'system',
    scopedClientCompanyId?: string,
  ): Promise<TransportRequestResponseDto> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const request = await this.repository.findById(requestId, scopedClientCompanyId, client);
      if (!request) {
        throw new TransportRequestNotFoundError(requestId);
      }

      request.confirm(dto.expectedVersionNo, toUuidOrNull(actorId) ?? undefined);
      await this.repository.saveRequest(request, client);

      await this.outboxRepository.append(client, {
        eventId: randomUUID(),
        tenantId,
        aggregateType: 'TransportRequest',
        aggregateId: request.id,
        aggregateVersion: request.version,
        schemaVersion: 1,
        occurredAt: new Date(),
        eventType: 'TransportRequestConfirmed',
        payload: toIntegrationPayload({
          id: request.id,
          clientCompanyId: request.clientCompanyId,
          confirmedVersionNo: request.currentVersionNo,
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
          'TRANSPORT_REQUEST_CONFIRMED',
          'TransportRequest',
          request.id,
          JSON.stringify({
            status: request.status,
            confirmedVersionNo: request.currentVersionNo,
          }),
        ],
      );

      const currentVersion = await this.repository.findVersion(
        request.id,
        request.currentVersionNo,
        client,
      );
      return this.toRequestDto(request, currentVersion ?? undefined);
    });
  }

  async reject(
    tenantId: string,
    requestId: string,
    dto: RejectTransportRequestDto,
    actorId = 'system',
    scopedClientCompanyId?: string,
  ): Promise<TransportRequestResponseDto> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const request = await this.repository.findById(requestId, scopedClientCompanyId, client);
      if (!request) {
        throw new TransportRequestNotFoundError(requestId);
      }

      request.reject(dto.expectedVersionNo, dto.reason, toUuidOrNull(actorId) ?? undefined);
      await this.repository.saveRequest(request, client);

      await this.outboxRepository.append(client, {
        eventId: randomUUID(),
        tenantId,
        aggregateType: 'TransportRequest',
        aggregateId: request.id,
        aggregateVersion: request.version,
        schemaVersion: 1,
        occurredAt: new Date(),
        eventType: 'TransportRequestRejected',
        payload: toIntegrationPayload({
          id: request.id,
          clientCompanyId: request.clientCompanyId,
          rejectedVersionNo: request.currentVersionNo,
          reason: request.rejectionReason,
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
          'TRANSPORT_REQUEST_REJECTED',
          'TransportRequest',
          request.id,
          JSON.stringify({
            status: request.status,
            rejectedVersionNo: request.currentVersionNo,
            reason: request.rejectionReason,
          }),
        ],
      );

      const currentVersion = await this.repository.findVersion(
        request.id,
        request.currentVersionNo,
        client,
      );
      return this.toRequestDto(request, currentVersion ?? undefined);
    });
  }

  async cancel(
    tenantId: string,
    requestId: string,
    dto: CancelTransportRequestDto = {},
    actorId = 'system',
    scopedClientCompanyId?: string,
  ): Promise<TransportRequestResponseDto> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const request = await this.repository.findById(requestId, scopedClientCompanyId, client);
      if (!request) {
        throw new TransportRequestNotFoundError(requestId);
      }

      request.cancel(dto.reason, toUuidOrNull(actorId) ?? undefined);
      await this.repository.saveRequest(request, client);

      await this.outboxRepository.append(client, {
        eventId: randomUUID(),
        tenantId,
        aggregateType: 'TransportRequest',
        aggregateId: request.id,
        aggregateVersion: request.version,
        schemaVersion: 1,
        occurredAt: new Date(),
        eventType: 'TransportRequestCancelled',
        payload: toIntegrationPayload({
          id: request.id,
          clientCompanyId: request.clientCompanyId,
          reason: request.cancellationReason,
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
          'TRANSPORT_REQUEST_CANCELLED',
          'TransportRequest',
          request.id,
          JSON.stringify({
            status: request.status,
            reason: request.cancellationReason,
          }),
        ],
      );

      return this.toRequestDto(request);
    });
  }

  async findById(
    tenantId: string,
    requestId: string,
    scopedClientCompanyId?: string,
  ): Promise<TransportRequestResponseDto> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const request = await this.repository.findById(requestId, scopedClientCompanyId, client);
      if (!request) {
        throw new TransportRequestNotFoundError(requestId);
      }
      const currentVersion = await this.repository.findVersion(
        request.id,
        request.currentVersionNo,
        client,
      );
      return this.toRequestDto(request, currentVersion ?? undefined);
    });
  }

  async list(
    tenantId: string,
    filter?: ListTransportRequestsFilter,
    scopedClientCompanyId?: string,
  ): Promise<{ items: TransportRequestResponseDto[]; total: number }> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const effectiveFilter: ListTransportRequestsFilter = {
        ...filter,
        clientCompanyId: scopedClientCompanyId ?? filter?.clientCompanyId,
      };
      const result = await this.repository.list(effectiveFilter, client);
      return {
        items: result.items.map((r) => this.toRequestDto(r)),
        total: result.total,
      };
    });
  }

  async listVersions(
    tenantId: string,
    requestId: string,
    scopedClientCompanyId?: string,
  ): Promise<TransportRequestVersionResponseDto[]> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const request = await this.repository.findById(requestId, scopedClientCompanyId, client);
      if (!request) {
        throw new TransportRequestNotFoundError(requestId);
      }
      const versions = await this.repository.listVersions(request.id, client);
      return versions.map((v) => this.toVersionDto(v));
    });
  }

  async getVersionDiff(
    tenantId: string,
    requestId: string,
    versionNo: number,
    scopedClientCompanyId?: string,
  ): Promise<{
    requestId: string;
    versionNo: number;
    changes: RequestVersionChangeResponseDto[];
  }> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const request = await this.repository.findById(requestId, scopedClientCompanyId, client);
      if (!request) {
        throw new TransportRequestNotFoundError(requestId);
      }
      const version = await this.repository.findVersion(request.id, versionNo, client);
      if (!version) {
        throw new TransportRequestVersionNotFoundError(request.id, versionNo);
      }
      return {
        requestId: request.id,
        versionNo: version.versionNo,
        changes: version.changes.map((c) => this.toChangeDto(c)),
      };
    });
  }

  private toRequestDto(
    request: TransportRequest,
    currentVersion?: TransportRequestVersion,
  ): TransportRequestResponseDto {
    return {
      id: request.id,
      tenantId: request.tenantId,
      clientCompanyId: request.clientCompanyId,
      currentVersionNo: request.currentVersionNo,
      status: request.status,
      submittedBy: request.submittedBy,
      submittedAt: request.submittedAt?.toISOString(),
      confirmedBy: request.confirmedBy,
      confirmedAt: request.confirmedAt?.toISOString(),
      rejectedBy: request.rejectedBy,
      rejectedAt: request.rejectedAt?.toISOString(),
      rejectionReason: request.rejectionReason,
      cancelledBy: request.cancelledBy,
      cancelledAt: request.cancelledAt?.toISOString(),
      cancellationReason: request.cancellationReason,
      version: request.version,
      createdAt: request.createdAt.toISOString(),
      updatedAt: request.updatedAt.toISOString(),
      currentVersion: currentVersion ? this.toVersionDto(currentVersion) : undefined,
    };
  }

  private toVersionDto(version: TransportRequestVersion): TransportRequestVersionResponseDto {
    return {
      id: version.id,
      transportRequestId: version.transportRequestId,
      versionNo: version.versionNo,
      requestedPickupAt: version.requestedPickupAt.toISOString(),
      requestedArrivalAt: version.requestedArrivalAt?.toISOString(),
      pickupLocationId: version.pickupLocationId,
      destinationLocationId: version.destinationLocationId,
      changeSummary: version.changeSummary,
      createdBy: version.createdBy,
      passengers: version.passengers.map((p) => ({
        id: p.id,
        employeeId: p.employeeId,
        pickupLocationId: p.pickupLocationId,
        destinationLocationId: p.destinationLocationId,
        specialRequirements: p.specialRequirements,
      })),
      changes: version.changes.map((c) => this.toChangeDto(c)),
      createdAt: version.createdAt.toISOString(),
    };
  }

  private toChangeDto(change: RequestVersionChangeRecord): RequestVersionChangeResponseDto {
    return {
      id: change.id,
      fieldPath: change.fieldPath,
      oldValue: change.oldValue,
      newValue: change.newValue,
      createdAt: change.createdAt.toISOString(),
    };
  }
}
