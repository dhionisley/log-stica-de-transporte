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
import { WorkService } from '../domain/work-service.entity';
import { ServiceAcceptance } from '../domain/service-acceptance.entity';
import { WithdrawalRequest } from '../domain/withdrawal-request.entity';
import {
  SchedulingConflictDetector,
  type SchedulingConflict,
} from '../domain/scheduling-conflict-detector';
import {
  type IWorkServiceRepository,
  type ListWorkServicesFilter,
  WORK_SERVICE_REPOSITORY_TOKEN,
} from '../domain/work-service.repository';
import {
  type AcceptanceDecision,
  type AcceptanceSource,
  type WithdrawalStatus,
  type WorkServiceStatus,
  WorkServiceDomainError,
} from '../domain/work-service.types';
import { toIntegrationPayload } from '../domain/work-service.events';

export interface CreateWorkServiceDto {
  clientCompanyId: string;
  employeeId: string;
  locationId: string;
  startsAt: Date | string;
  endsAt: Date | string;
  acceptanceDeadline: Date | string;
  overrideConflicts?: boolean;
  overrideReason?: string;
}

export interface RespondWorkServiceDto {
  reason?: string;
  source?: AcceptanceSource;
}

export interface RequestWithdrawalDto {
  reason: string;
}

export interface ReviewWithdrawalDto {
  decision: 'APPROVE' | 'REJECT';
  reviewReason?: string;
}

export interface WorkServiceResponseDto {
  id: string;
  tenantId: string;
  clientCompanyId: string;
  employeeId: string;
  locationId: string;
  startsAt: string;
  endsAt: string;
  acceptanceDeadline: string;
  status: WorkServiceStatus;
  createdBy?: string;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface ServiceAcceptanceResponseDto {
  id: string;
  tenantId: string;
  workServiceId: string;
  decision: AcceptanceDecision;
  reason?: string;
  actorId?: string;
  occurredAt: string;
  source: AcceptanceSource;
}

export interface WithdrawalRequestResponseDto {
  id: string;
  tenantId: string;
  workServiceId: string;
  requestedBy: string;
  reason: string;
  status: WithdrawalStatus;
  reviewedBy?: string;
  reviewedAt?: string;
  reviewReason?: string;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export class WorkServiceNotFoundError extends Error {
  constructor(id: string) {
    super(`Work service not found: ${id}`);
    this.name = 'WorkServiceNotFoundError';
  }
}

export class WithdrawalRequestNotFoundError extends Error {
  constructor(id: string) {
    super(`Withdrawal request not found: ${id}`);
    this.name = 'WithdrawalRequestNotFoundError';
  }
}

export class WorkServiceConflictError extends Error {
  constructor(
    public readonly conflicts: SchedulingConflict[],
  ) {
    super(
      `Scheduling conflict detected: ${conflicts.map((c) => c.message).join('; ')}`,
    );
    this.name = 'WorkServiceConflictError';
  }
}

export class WorkServiceOfferExpiredError extends Error {
  constructor(id: string) {
    super(`Work service offer ${id} has expired`);
    this.name = 'WorkServiceOfferExpiredError';
  }
}

export class WorkServiceReferenceNotFoundError extends Error {
  constructor(resource: string, id: string) {
    super(`${resource} not found in tenant: ${id}`);
    this.name = 'WorkServiceReferenceNotFoundError';
  }
}

function toUuidOrNull(val?: string | null): string | null {
  if (!val) return null;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val)
    ? val
    : null;
}

const CONFLICT_WINDOW_PADDING_MS = 2 * 60 * 60 * 1000; // 2 horas de margem para busca de deslocamento

@Injectable()
export class WorkServiceManagementService {
  constructor(
    @Inject(POSTGRES_POOL)
    private readonly pool: Pool,
    @Inject(WORK_SERVICE_REPOSITORY_TOKEN)
    private readonly repository: IWorkServiceRepository,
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

  async create(
    tenantId: string,
    dto: CreateWorkServiceDto,
    actorId = 'system',
    scopedClientCompanyId?: string,
  ): Promise<WorkServiceResponseDto> {
    if (scopedClientCompanyId && dto.clientCompanyId !== scopedClientCompanyId) {
      throw new WorkServiceReferenceNotFoundError('ClientCompany', dto.clientCompanyId);
    }

    const startsAt = typeof dto.startsAt === 'string' ? new Date(dto.startsAt) : dto.startsAt;
    const endsAt = typeof dto.endsAt === 'string' ? new Date(dto.endsAt) : dto.endsAt;
    const acceptanceDeadline =
      typeof dto.acceptanceDeadline === 'string'
        ? new Date(dto.acceptanceDeadline)
        : dto.acceptanceDeadline;

    return this.withTenantTransaction(tenantId, async (client) => {
      const company = await this.clientCompanyRepository.findById(dto.clientCompanyId, client);
      if (!company || company.tenantId !== tenantId) {
        throw new WorkServiceReferenceNotFoundError('ClientCompany', dto.clientCompanyId);
      }

      const employee = await this.workforceRepository.findEmployeeById(dto.employeeId, client);
      if (!employee || employee.tenantId !== tenantId) {
        throw new WorkServiceReferenceNotFoundError('Employee', dto.employeeId);
      }

      const location = await this.locationRepository.findById(dto.locationId, client);
      if (!location || location.tenantId !== tenantId) {
        throw new WorkServiceReferenceNotFoundError('ServiceLocation', dto.locationId);
      }

      // Validação do domínio antes de checar conflitos
      const workService = WorkService.create({
        tenantId,
        clientCompanyId: dto.clientCompanyId,
        employeeId: dto.employeeId,
        locationId: dto.locationId,
        startsAt,
        endsAt,
        acceptanceDeadline,
        createdBy: toUuidOrNull(actorId) ?? undefined,
      });

      // Detecção de conflitos na agenda do colaborador
      const windowStart = new Date(startsAt.getTime() - CONFLICT_WINDOW_PADDING_MS);
      const windowEnd = new Date(endsAt.getTime() + CONFLICT_WINDOW_PADDING_MS);
      const existingServices = await this.repository.listActiveByEmployeeInWindow(
        dto.employeeId,
        windowStart,
        windowEnd,
        client,
      );

      const conflictResult = SchedulingConflictDetector.detect(
        {
          employeeId: dto.employeeId,
          locationId: dto.locationId,
          startsAt,
          endsAt,
        },
        existingServices,
      );

      if (conflictResult.hasConflict) {
        if (!dto.overrideConflicts || !dto.overrideReason?.trim()) {
          throw new WorkServiceConflictError(conflictResult.conflicts);
        }
      }

      await this.repository.save(workService, client);

      await this.outboxRepository.append(client, {
        eventId: randomUUID(),
        tenantId,
        aggregateType: 'WorkService',
        aggregateId: workService.id,
        aggregateVersion: workService.version,
        schemaVersion: 1,
        occurredAt: new Date(),
        eventType: 'WorkServiceOffered',
        payload: toIntegrationPayload({
          id: workService.id,
          tenantId: workService.tenantId,
          clientCompanyId: workService.clientCompanyId,
          employeeId: workService.employeeId,
          locationId: workService.locationId,
          startsAt: workService.startsAt.toISOString(),
          endsAt: workService.endsAt.toISOString(),
          acceptanceDeadline: workService.acceptanceDeadline.toISOString(),
          conflictOverridden: conflictResult.hasConflict,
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
          'WORK_SERVICE_OFFERED',
          'WorkService',
          workService.id,
          JSON.stringify({
            clientCompanyId: workService.clientCompanyId,
            employeeId: workService.employeeId,
            locationId: workService.locationId,
            startsAt: workService.startsAt.toISOString(),
            endsAt: workService.endsAt.toISOString(),
            status: workService.status,
            conflictOverrideReason: conflictResult.hasConflict ? dto.overrideReason?.trim() : undefined,
          }),
        ],
      );

      return this.toWorkServiceDto(workService);
    });
  }

  async accept(
    tenantId: string,
    workServiceId: string,
    dto: RespondWorkServiceDto = {},
    actorId = 'system',
    atDate: Date = new Date(),
  ): Promise<{ service: WorkServiceResponseDto; acceptance: ServiceAcceptanceResponseDto }> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const workService = await this.repository.findById(workServiceId, undefined, client);
      if (!workService) {
        throw new WorkServiceNotFoundError(workServiceId);
      }

      if (workService.isOfferExpired(atDate)) {
        throw new WorkServiceOfferExpiredError(workServiceId);
      }

      // Revalida conflitos contra serviços já aceitos antes de confirmar o aceite
      const windowStart = new Date(workService.startsAt.getTime() - CONFLICT_WINDOW_PADDING_MS);
      const windowEnd = new Date(workService.endsAt.getTime() + CONFLICT_WINDOW_PADDING_MS);
      const existingServices = await this.repository.listActiveByEmployeeInWindow(
        workService.employeeId,
        windowStart,
        windowEnd,
        client,
      );
      const acceptedOnly = existingServices.filter((s) => s.status === 'ACCEPTED');
      const conflictResult = SchedulingConflictDetector.detect(
        {
          id: workService.id,
          employeeId: workService.employeeId,
          locationId: workService.locationId,
          startsAt: workService.startsAt,
          endsAt: workService.endsAt,
        },
        acceptedOnly,
        atDate,
      );
      if (conflictResult.hasConflict) {
        throw new WorkServiceConflictError(conflictResult.conflicts);
      }

      workService.accept(atDate);
      const acceptance = ServiceAcceptance.create({
        tenantId,
        workServiceId: workService.id,
        decision: 'ACCEPT',
        reason: dto.reason,
        actorId: toUuidOrNull(actorId) ?? undefined,
        source: dto.source ?? 'MOBILE_APP',
      });

      await this.repository.save(workService, client);
      await this.repository.saveAcceptance(acceptance, client);

      await this.outboxRepository.append(client, {
        eventId: randomUUID(),
        tenantId,
        aggregateType: 'WorkService',
        aggregateId: workService.id,
        aggregateVersion: workService.version,
        schemaVersion: 1,
        occurredAt: new Date(),
        eventType: 'WorkServiceAccepted',
        payload: toIntegrationPayload({
          id: workService.id,
          employeeId: workService.employeeId,
          clientCompanyId: workService.clientCompanyId,
          acceptanceId: acceptance.id,
          source: acceptance.source,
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
          'WORK_SERVICE_ACCEPTED',
          'WorkService',
          workService.id,
          JSON.stringify({
            status: workService.status,
            acceptanceId: acceptance.id,
            source: acceptance.source,
          }),
        ],
      );

      return {
        service: this.toWorkServiceDto(workService),
        acceptance: this.toAcceptanceDto(acceptance),
      };
    });
  }

  async refuse(
    tenantId: string,
    workServiceId: string,
    dto: RespondWorkServiceDto,
    actorId = 'system',
    atDate: Date = new Date(),
  ): Promise<{ service: WorkServiceResponseDto; acceptance: ServiceAcceptanceResponseDto }> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const workService = await this.repository.findById(workServiceId, undefined, client);
      if (!workService) {
        throw new WorkServiceNotFoundError(workServiceId);
      }

      if (workService.isOfferExpired(atDate)) {
        throw new WorkServiceOfferExpiredError(workServiceId);
      }

      const acceptance = ServiceAcceptance.create({
        tenantId,
        workServiceId: workService.id,
        decision: 'REFUSE',
        reason: dto.reason,
        actorId: toUuidOrNull(actorId) ?? undefined,
        source: dto.source ?? 'MOBILE_APP',
      });

      workService.refuse(atDate);

      await this.repository.save(workService, client);
      await this.repository.saveAcceptance(acceptance, client);

      await this.outboxRepository.append(client, {
        eventId: randomUUID(),
        tenantId,
        aggregateType: 'WorkService',
        aggregateId: workService.id,
        aggregateVersion: workService.version,
        schemaVersion: 1,
        occurredAt: new Date(),
        eventType: 'WorkServiceRefused',
        payload: toIntegrationPayload({
          id: workService.id,
          employeeId: workService.employeeId,
          clientCompanyId: workService.clientCompanyId,
          acceptanceId: acceptance.id,
          reason: acceptance.reason,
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
          'WORK_SERVICE_REFUSED',
          'WorkService',
          workService.id,
          JSON.stringify({
            status: workService.status,
            acceptanceId: acceptance.id,
            reason: acceptance.reason,
          }),
        ],
      );

      return {
        service: this.toWorkServiceDto(workService),
        acceptance: this.toAcceptanceDto(acceptance),
      };
    });
  }

  async requestWithdrawal(
    tenantId: string,
    workServiceId: string,
    dto: RequestWithdrawalDto,
    requestedBy: string,
  ): Promise<WithdrawalRequestResponseDto> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const workService = await this.repository.findById(workServiceId, undefined, client);
      if (!workService) {
        throw new WorkServiceNotFoundError(workServiceId);
      }

      if (workService.status !== 'ACCEPTED') {
        throw new WorkServiceDomainError(
          `Cannot request withdrawal for work service in status ${workService.status}`,
        );
      }

      const requesterUuid = toUuidOrNull(requestedBy) ?? workService.employeeId;
      const withdrawal = WithdrawalRequest.create({
        tenantId,
        workServiceId: workService.id,
        requestedBy: requesterUuid,
        reason: dto.reason,
      });

      await this.repository.saveWithdrawalRequest(withdrawal, client);

      await this.outboxRepository.append(client, {
        eventId: randomUUID(),
        tenantId,
        aggregateType: 'WorkService',
        aggregateId: workService.id,
        aggregateVersion: workService.version,
        schemaVersion: 1,
        occurredAt: new Date(),
        eventType: 'WorkServiceWithdrawalRequested',
        payload: toIntegrationPayload({
          withdrawalId: withdrawal.id,
          workServiceId: workService.id,
          employeeId: workService.employeeId,
          reason: withdrawal.reason,
        }),
      });

      await client.query(
        `INSERT INTO audit.audit_records (
           tenant_id, actor_type, actor_id, action, resource_type, resource_id, after_state
         ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
        [
          tenantId,
          'USER',
          toUuidOrNull(requestedBy),
          'WORK_SERVICE_WITHDRAWAL_REQUESTED',
          'WithdrawalRequest',
          withdrawal.id,
          JSON.stringify({
            workServiceId: workService.id,
            reason: withdrawal.reason,
            status: withdrawal.status,
          }),
        ],
      );

      return this.toWithdrawalDto(withdrawal);
    });
  }

  async reviewWithdrawal(
    tenantId: string,
    withdrawalId: string,
    dto: ReviewWithdrawalDto,
    reviewerId = 'system',
    scopedClientCompanyId?: string,
  ): Promise<{ withdrawal: WithdrawalRequestResponseDto; service: WorkServiceResponseDto }> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const withdrawal = await this.repository.findWithdrawalRequestById(withdrawalId, client);
      if (!withdrawal) {
        throw new WithdrawalRequestNotFoundError(withdrawalId);
      }

      const workService = await this.repository.findById(
        withdrawal.workServiceId,
        scopedClientCompanyId,
        client,
      );
      if (!workService) {
        throw new WorkServiceNotFoundError(withdrawal.workServiceId);
      }

      const reviewerUuid = toUuidOrNull(reviewerId) ?? randomUUID();

      if (dto.decision === 'APPROVE') {
        withdrawal.approve(reviewerUuid, dto.reviewReason);
        workService.cancel();

        await this.repository.saveWithdrawalRequest(withdrawal, client);
        await this.repository.save(workService, client);

        await this.outboxRepository.append(client, {
          eventId: randomUUID(),
          tenantId,
          aggregateType: 'WorkService',
          aggregateId: workService.id,
          aggregateVersion: workService.version,
          schemaVersion: 1,
          occurredAt: new Date(),
          eventType: 'WorkServiceWithdrawalApproved',
          payload: toIntegrationPayload({
            withdrawalId: withdrawal.id,
            workServiceId: workService.id,
            reviewReason: withdrawal.reviewReason,
          }),
        });

        await client.query(
          `INSERT INTO audit.audit_records (
             tenant_id, actor_type, actor_id, action, resource_type, resource_id, after_state
           ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
          [
            tenantId,
            'USER',
            toUuidOrNull(reviewerId),
            'WORK_SERVICE_WITHDRAWAL_APPROVED',
            'WithdrawalRequest',
            withdrawal.id,
            JSON.stringify({
              workServiceId: workService.id,
              serviceStatus: workService.status,
              reviewReason: withdrawal.reviewReason,
            }),
          ],
        );
      } else {
        withdrawal.reject(reviewerUuid, dto.reviewReason ?? '');
        await this.repository.saveWithdrawalRequest(withdrawal, client);

        await this.outboxRepository.append(client, {
          eventId: randomUUID(),
          tenantId,
          aggregateType: 'WorkService',
          aggregateId: workService.id,
          aggregateVersion: workService.version,
          schemaVersion: 1,
          occurredAt: new Date(),
          eventType: 'WorkServiceWithdrawalRejected',
          payload: toIntegrationPayload({
            withdrawalId: withdrawal.id,
            workServiceId: workService.id,
            reviewReason: withdrawal.reviewReason,
          }),
        });

        await client.query(
          `INSERT INTO audit.audit_records (
             tenant_id, actor_type, actor_id, action, resource_type, resource_id, after_state
           ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
          [
            tenantId,
            'USER',
            toUuidOrNull(reviewerId),
            'WORK_SERVICE_WITHDRAWAL_REJECTED',
            'WithdrawalRequest',
            withdrawal.id,
            JSON.stringify({
              workServiceId: workService.id,
              reviewReason: withdrawal.reviewReason,
            }),
          ],
        );
      }

      return {
        withdrawal: this.toWithdrawalDto(withdrawal),
        service: this.toWorkServiceDto(workService),
      };
    });
  }

  async findById(
    tenantId: string,
    id: string,
    scopedClientCompanyId?: string,
  ): Promise<WorkServiceResponseDto> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const workService = await this.repository.findById(id, scopedClientCompanyId, client);
      if (!workService) {
        throw new WorkServiceNotFoundError(id);
      }
      return this.toWorkServiceDto(workService);
    });
  }

  async list(
    tenantId: string,
    filter?: ListWorkServicesFilter,
    scopedClientCompanyId?: string,
  ): Promise<{ items: WorkServiceResponseDto[]; total: number }> {
    return this.withTenantTransaction(tenantId, async (client) => {
      // Gate de privacidade multi-company: restringe obrigatoriamente ao contratante autenticado
      const effectiveFilter: ListWorkServicesFilter = {
        ...filter,
        clientCompanyId: scopedClientCompanyId ?? filter?.clientCompanyId,
      };
      const result = await this.repository.list(effectiveFilter, client);
      return {
        items: result.items.map((item) => this.toWorkServiceDto(item)),
        total: result.total,
      };
    });
  }

  async listAcceptances(
    tenantId: string,
    workServiceId: string,
    scopedClientCompanyId?: string,
  ): Promise<ServiceAcceptanceResponseDto[]> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const workService = await this.repository.findById(
        workServiceId,
        scopedClientCompanyId,
        client,
      );
      if (!workService) {
        throw new WorkServiceNotFoundError(workServiceId);
      }
      const items = await this.repository.listAcceptances(workServiceId, client);
      return items.map((a) => this.toAcceptanceDto(a));
    });
  }

  async listWithdrawals(
    tenantId: string,
    workServiceId: string,
    scopedClientCompanyId?: string,
  ): Promise<WithdrawalRequestResponseDto[]> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const workService = await this.repository.findById(
        workServiceId,
        scopedClientCompanyId,
        client,
      );
      if (!workService) {
        throw new WorkServiceNotFoundError(workServiceId);
      }
      const items = await this.repository.listWithdrawalRequests(workServiceId, client);
      return items.map((w) => this.toWithdrawalDto(w));
    });
  }

  private toWorkServiceDto(service: WorkService): WorkServiceResponseDto {
    return {
      id: service.id,
      tenantId: service.tenantId,
      clientCompanyId: service.clientCompanyId,
      employeeId: service.employeeId,
      locationId: service.locationId,
      startsAt: service.startsAt.toISOString(),
      endsAt: service.endsAt.toISOString(),
      acceptanceDeadline: service.acceptanceDeadline.toISOString(),
      status: service.status,
      createdBy: service.createdBy,
      version: service.version,
      createdAt: service.createdAt.toISOString(),
      updatedAt: service.updatedAt.toISOString(),
    };
  }

  private toAcceptanceDto(acceptance: ServiceAcceptance): ServiceAcceptanceResponseDto {
    return {
      id: acceptance.id,
      tenantId: acceptance.tenantId,
      workServiceId: acceptance.workServiceId,
      decision: acceptance.decision,
      reason: acceptance.reason,
      actorId: acceptance.actorId,
      occurredAt: acceptance.occurredAt.toISOString(),
      source: acceptance.source,
    };
  }

  private toWithdrawalDto(withdrawal: WithdrawalRequest): WithdrawalRequestResponseDto {
    return {
      id: withdrawal.id,
      tenantId: withdrawal.tenantId,
      workServiceId: withdrawal.workServiceId,
      requestedBy: withdrawal.requestedBy,
      reason: withdrawal.reason,
      status: withdrawal.status,
      reviewedBy: withdrawal.reviewedBy,
      reviewedAt: withdrawal.reviewedAt?.toISOString(),
      reviewReason: withdrawal.reviewReason,
      version: withdrawal.version,
      createdAt: withdrawal.createdAt.toISOString(),
      updatedAt: withdrawal.updatedAt.toISOString(),
    };
  }
}
