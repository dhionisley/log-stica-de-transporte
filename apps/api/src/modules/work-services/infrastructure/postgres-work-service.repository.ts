import { Inject, Injectable } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { POSTGRES_POOL } from '../../../common/database/database.module';
import { WorkService, type WorkServiceProps } from '../domain/work-service.entity';
import {
  ServiceAcceptance,
  type ServiceAcceptanceProps,
} from '../domain/service-acceptance.entity';
import {
  WithdrawalRequest,
  type WithdrawalRequestProps,
} from '../domain/withdrawal-request.entity';
import type {
  IWorkServiceRepository,
  ListWorkServicesFilter,
} from '../domain/work-service.repository';
import {
  type AcceptanceDecision,
  type AcceptanceSource,
  type WithdrawalStatus,
  type WorkServiceStatus,
  WorkServiceDomainError,
} from '../domain/work-service.types';

interface WorkServiceRow {
  id: string;
  tenant_id: string;
  client_company_id: string;
  employee_id: string;
  location_id: string;
  starts_at: Date;
  ends_at: Date;
  acceptance_deadline: Date;
  status: WorkServiceStatus;
  created_by: string | null;
  version: string | number;
  created_at: Date;
  updated_at: Date;
}

interface ServiceAcceptanceRow {
  id: string;
  tenant_id: string;
  work_service_id: string;
  decision: AcceptanceDecision;
  reason: string | null;
  actor_id: string | null;
  occurred_at: Date;
  source: AcceptanceSource;
}

interface WithdrawalRequestRow {
  id: string;
  tenant_id: string;
  work_service_id: string;
  requested_by: string;
  reason: string;
  status: WithdrawalStatus;
  reviewed_by: string | null;
  reviewed_at: Date | null;
  review_reason: string | null;
  version: string | number;
  created_at: Date;
  updated_at: Date;
}

@Injectable()
export class PostgresWorkServiceRepository implements IWorkServiceRepository {
  constructor(
    @Inject(POSTGRES_POOL)
    private readonly pool: Pool,
  ) {}

  private getRunner(client?: PoolClient): Pool | PoolClient {
    return client ?? this.pool;
  }

  async save(service: WorkService, client?: PoolClient): Promise<void> {
    const runner = this.getRunner(client);

    const existing = await runner.query<{ version: string | number }>(
      `SELECT version FROM service.work_services WHERE id = $1`,
      [service.id],
    );

    if (existing.rows.length === 0) {
      await runner.query(
        `INSERT INTO service.work_services (
           id, tenant_id, client_company_id, employee_id, location_id,
           starts_at, ends_at, acceptance_deadline, status, created_by,
           version, created_at, updated_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
        [
          service.id,
          service.tenantId,
          service.clientCompanyId,
          service.employeeId,
          service.locationId,
          service.startsAt,
          service.endsAt,
          service.acceptanceDeadline,
          service.status,
          service.createdBy ?? null,
          service.version,
          service.createdAt,
          service.updatedAt,
        ],
      );
    } else {
      const updateRes = await runner.query(
        `UPDATE service.work_services SET
           status = $1,
           version = version + 1,
           updated_at = $2
         WHERE id = $3 AND tenant_id = $4 AND version = $5
         RETURNING version`,
        [
          service.status,
          service.updatedAt,
          service.id,
          service.tenantId,
          service.version,
        ],
      );

      if (updateRes.rowCount === 0) {
        throw new WorkServiceDomainError(
          `WorkService optimistic lock conflict for id ${service.id} (version ${service.version})`,
        );
      }
    }
  }

  async findById(
    id: string,
    scopedClientCompanyId?: string,
    client?: PoolClient,
  ): Promise<WorkService | null> {
    const runner = this.getRunner(client);
    const values: unknown[] = [id];
    let companyFilter = '';

    if (scopedClientCompanyId) {
      companyFilter = 'AND client_company_id = $2';
      values.push(scopedClientCompanyId);
    }

    const res = await runner.query<WorkServiceRow>(
      `SELECT id, tenant_id, client_company_id, employee_id, location_id,
              starts_at, ends_at, acceptance_deadline, status, created_by,
              version, created_at, updated_at
       FROM service.work_services
       WHERE id = $1 ${companyFilter}`,
      values,
    );

    if (res.rows.length === 0) {
      return null;
    }

    return this.mapToWorkService(res.rows[0]);
  }

  async list(
    filter?: ListWorkServicesFilter,
    client?: PoolClient,
  ): Promise<{ items: WorkService[]; total: number }> {
    const runner = this.getRunner(client);
    const conditions: string[] = [];
    const values: unknown[] = [];
    let idx = 1;

    if (filter?.clientCompanyId) {
      conditions.push(`client_company_id = $${idx++}`);
      values.push(filter.clientCompanyId);
    }

    if (filter?.employeeId) {
      conditions.push(`employee_id = $${idx++}`);
      values.push(filter.employeeId);
    }

    if (filter?.locationId) {
      conditions.push(`location_id = $${idx++}`);
      values.push(filter.locationId);
    }

    if (filter?.status) {
      conditions.push(`status = $${idx++}`);
      values.push(filter.status);
    }

    if (filter?.fromDate) {
      conditions.push(`ends_at >= $${idx++}`);
      values.push(filter.fromDate);
    }

    if (filter?.toDate) {
      conditions.push(`starts_at <= $${idx++}`);
      values.push(filter.toDate);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const countRes = await runner.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM service.work_services ${whereClause}`,
      values,
    );
    const total = Number.parseInt(countRes.rows[0]?.count ?? '0', 10);

    const limit = filter?.limit ?? 50;
    const offset = filter?.offset ?? 0;

    const query = `
      SELECT id, tenant_id, client_company_id, employee_id, location_id,
             starts_at, ends_at, acceptance_deadline, status, created_by,
             version, created_at, updated_at
      FROM service.work_services
      ${whereClause}
      ORDER BY starts_at ASC
      LIMIT $${idx++} OFFSET $${idx++}
    `;

    values.push(limit, offset);
    const rowsRes = await runner.query<WorkServiceRow>(query, values);
    const items = rowsRes.rows.map((row) => this.mapToWorkService(row));

    return { items, total };
  }

  async listActiveByEmployeeInWindow(
    employeeId: string,
    windowStart: Date,
    windowEnd: Date,
    client?: PoolClient,
  ): Promise<WorkService[]> {
    const runner = this.getRunner(client);
    const res = await runner.query<WorkServiceRow>(
      `SELECT id, tenant_id, client_company_id, employee_id, location_id,
              starts_at, ends_at, acceptance_deadline, status, created_by,
              version, created_at, updated_at
       FROM service.work_services
       WHERE employee_id = $1
         AND status IN ('OFFERED', 'ACCEPTED')
         AND ends_at >= $2
         AND starts_at <= $3
       ORDER BY starts_at ASC`,
      [employeeId, windowStart, windowEnd],
    );

    return res.rows.map((row) => this.mapToWorkService(row));
  }

  async saveAcceptance(acceptance: ServiceAcceptance, client?: PoolClient): Promise<void> {
    const runner = this.getRunner(client);
    await runner.query(
      `INSERT INTO service.service_acceptances (
         id, tenant_id, work_service_id, decision, reason, actor_id, occurred_at, source
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        acceptance.id,
        acceptance.tenantId,
        acceptance.workServiceId,
        acceptance.decision,
        acceptance.reason ?? null,
        acceptance.actorId ?? null,
        acceptance.occurredAt,
        acceptance.source,
      ],
    );
  }

  async listAcceptances(workServiceId: string, client?: PoolClient): Promise<ServiceAcceptance[]> {
    const runner = this.getRunner(client);
    const res = await runner.query<ServiceAcceptanceRow>(
      `SELECT id, tenant_id, work_service_id, decision, reason, actor_id, occurred_at, source
       FROM service.service_acceptances
       WHERE work_service_id = $1
       ORDER BY occurred_at ASC`,
      [workServiceId],
    );

    return res.rows.map((row) => this.mapToAcceptance(row));
  }

  async saveWithdrawalRequest(request: WithdrawalRequest, client?: PoolClient): Promise<void> {
    const runner = this.getRunner(client);

    const existing = await runner.query<{ version: string | number }>(
      `SELECT version FROM service.withdrawal_requests WHERE id = $1`,
      [request.id],
    );

    if (existing.rows.length === 0) {
      await runner.query(
        `INSERT INTO service.withdrawal_requests (
           id, tenant_id, work_service_id, requested_by, reason, status,
           reviewed_by, reviewed_at, review_reason, version, created_at, updated_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
        [
          request.id,
          request.tenantId,
          request.workServiceId,
          request.requestedBy,
          request.reason,
          request.status,
          request.reviewedBy ?? null,
          request.reviewedAt ?? null,
          request.reviewReason ?? null,
          request.version,
          request.createdAt,
          request.updatedAt,
        ],
      );
    } else {
      const updateRes = await runner.query(
        `UPDATE service.withdrawal_requests SET
           status = $1,
           reviewed_by = $2,
           reviewed_at = $3,
           review_reason = $4,
           version = version + 1,
           updated_at = $5
         WHERE id = $6 AND tenant_id = $7 AND version = $8
         RETURNING version`,
        [
          request.status,
          request.reviewedBy ?? null,
          request.reviewedAt ?? null,
          request.reviewReason ?? null,
          request.updatedAt,
          request.id,
          request.tenantId,
          request.version,
        ],
      );

      if (updateRes.rowCount === 0) {
        throw new WorkServiceDomainError(
          `WithdrawalRequest optimistic lock conflict for id ${request.id} (version ${request.version})`,
        );
      }
    }
  }

  async findWithdrawalRequestById(
    id: string,
    client?: PoolClient,
  ): Promise<WithdrawalRequest | null> {
    const runner = this.getRunner(client);
    const res = await runner.query<WithdrawalRequestRow>(
      `SELECT id, tenant_id, work_service_id, requested_by, reason, status,
              reviewed_by, reviewed_at, review_reason, version, created_at, updated_at
       FROM service.withdrawal_requests
       WHERE id = $1`,
      [id],
    );

    if (res.rows.length === 0) {
      return null;
    }

    return this.mapToWithdrawalRequest(res.rows[0]);
  }

  async listWithdrawalRequests(
    workServiceId: string,
    client?: PoolClient,
  ): Promise<WithdrawalRequest[]> {
    const runner = this.getRunner(client);
    const res = await runner.query<WithdrawalRequestRow>(
      `SELECT id, tenant_id, work_service_id, requested_by, reason, status,
              reviewed_by, reviewed_at, review_reason, version, created_at, updated_at
       FROM service.withdrawal_requests
       WHERE work_service_id = $1
       ORDER BY created_at ASC`,
      [workServiceId],
    );

    return res.rows.map((row) => this.mapToWithdrawalRequest(row));
  }

  private mapToWorkService(row: WorkServiceRow): WorkService {
    const props: WorkServiceProps = {
      id: row.id,
      tenantId: row.tenant_id,
      clientCompanyId: row.client_company_id,
      employeeId: row.employee_id,
      locationId: row.location_id,
      startsAt: new Date(row.starts_at),
      endsAt: new Date(row.ends_at),
      acceptanceDeadline: new Date(row.acceptance_deadline),
      status: row.status,
      createdBy: row.created_by ?? undefined,
      version: Number(row.version),
      createdAt: new Date(row.created_at),
      updatedAt: new Date(row.updated_at),
    };
    return WorkService.reconstitute(props);
  }

  private mapToAcceptance(row: ServiceAcceptanceRow): ServiceAcceptance {
    const props: ServiceAcceptanceProps = {
      id: row.id,
      tenantId: row.tenant_id,
      workServiceId: row.work_service_id,
      decision: row.decision,
      reason: row.reason ?? undefined,
      actorId: row.actor_id ?? undefined,
      occurredAt: new Date(row.occurred_at),
      source: row.source,
    };
    return ServiceAcceptance.reconstitute(props);
  }

  private mapToWithdrawalRequest(row: WithdrawalRequestRow): WithdrawalRequest {
    const props: WithdrawalRequestProps = {
      id: row.id,
      tenantId: row.tenant_id,
      workServiceId: row.work_service_id,
      requestedBy: row.requested_by,
      reason: row.reason,
      status: row.status,
      reviewedBy: row.reviewed_by ?? undefined,
      reviewedAt: row.reviewed_at ? new Date(row.reviewed_at) : undefined,
      reviewReason: row.review_reason ?? undefined,
      version: Number(row.version),
      createdAt: new Date(row.created_at),
      updatedAt: new Date(row.updated_at),
    };
    return WithdrawalRequest.reconstitute(props);
  }
}
