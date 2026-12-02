import { Inject, Injectable } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { POSTGRES_POOL } from '../../../common/database/database.module';
import {
  TransportRequest,
  type TransportRequestProps,
} from '../domain/transport-request.entity';
import {
  TransportRequestVersion,
  type TransportRequestVersionProps,
} from '../domain/transport-request-version.entity';
import type {
  ITransportRequestRepository,
  ListTransportRequestsFilter,
} from '../domain/transport-request.repository';
import {
  type RequestVersionChangeRecord,
  type RequestedPassengerRecord,
  type TransportRequestStatus,
  TransportRequestDomainError,
} from '../domain/transport-request.types';

interface TransportRequestRow {
  id: string;
  tenant_id: string;
  client_company_id: string;
  current_version_no: number;
  status: TransportRequestStatus;
  submitted_by: string | null;
  submitted_at: Date | null;
  confirmed_by: string | null;
  confirmed_at: Date | null;
  rejected_by: string | null;
  rejected_at: Date | null;
  rejection_reason: string | null;
  cancelled_by: string | null;
  cancelled_at: Date | null;
  cancellation_reason: string | null;
  version: string | number;
  created_at: Date;
  updated_at: Date;
}

interface TransportRequestVersionRow {
  id: string;
  tenant_id: string;
  transport_request_id: string;
  version_no: number;
  requested_pickup_at: Date;
  requested_arrival_at: Date | null;
  pickup_location_id: string | null;
  destination_location_id: string | null;
  change_summary: string | null;
  created_by: string | null;
  payload_snapshot: Record<string, unknown> | string;
  created_at: Date;
}

interface RequestedPassengerRow {
  id: string;
  tenant_id: string;
  request_version_id: string;
  employee_id: string;
  pickup_location_id: string | null;
  destination_location_id: string | null;
  special_requirements: Record<string, unknown> | string;
  created_at: Date;
}

interface RequestVersionChangeRow {
  id: string;
  tenant_id: string;
  request_version_id: string;
  field_path: string;
  old_value: unknown;
  new_value: unknown;
  created_at: Date;
}

@Injectable()
export class PostgresTransportRequestRepository implements ITransportRequestRepository {
  constructor(
    @Inject(POSTGRES_POOL)
    private readonly pool: Pool,
  ) {}

  private getRunner(client?: PoolClient): Pool | PoolClient {
    return client ?? this.pool;
  }

  async saveRequest(request: TransportRequest, client?: PoolClient): Promise<void> {
    const runner = this.getRunner(client);

    const existing = await runner.query<{ version: string | number }>(
      `SELECT version FROM transport.transport_requests WHERE id = $1`,
      [request.id],
    );

    if (existing.rows.length === 0) {
      await runner.query(
        `INSERT INTO transport.transport_requests (
           id, tenant_id, client_company_id, current_version_no, status,
           submitted_by, submitted_at, confirmed_by, confirmed_at,
           rejected_by, rejected_at, rejection_reason,
           cancelled_by, cancelled_at, cancellation_reason,
           version, created_at, updated_at
         ) VALUES (
           $1, $2, $3, $4, $5,
           $6, $7, $8, $9,
           $10, $11, $12,
           $13, $14, $15,
           $16, $17, $18
         )`,
        [
          request.id,
          request.tenantId,
          request.clientCompanyId,
          request.currentVersionNo,
          request.status,
          request.submittedBy ?? null,
          request.submittedAt ?? null,
          request.confirmedBy ?? null,
          request.confirmedAt ?? null,
          request.rejectedBy ?? null,
          request.rejectedAt ?? null,
          request.rejectionReason ?? null,
          request.cancelledBy ?? null,
          request.cancelledAt ?? null,
          request.cancellationReason ?? null,
          request.version,
          request.createdAt,
          request.updatedAt,
        ],
      );
    } else {
      const updateRes = await runner.query(
        `UPDATE transport.transport_requests SET
           current_version_no = $1,
           status = $2,
           submitted_by = $3,
           submitted_at = $4,
           confirmed_by = $5,
           confirmed_at = $6,
           rejected_by = $7,
           rejected_at = $8,
           rejection_reason = $9,
           cancelled_by = $10,
           cancelled_at = $11,
           cancellation_reason = $12,
           version = version + 1,
           updated_at = $13
         WHERE id = $14 AND tenant_id = $15 AND version = $16
         RETURNING version`,
        [
          request.currentVersionNo,
          request.status,
          request.submittedBy ?? null,
          request.submittedAt ?? null,
          request.confirmedBy ?? null,
          request.confirmedAt ?? null,
          request.rejectedBy ?? null,
          request.rejectedAt ?? null,
          request.rejectionReason ?? null,
          request.cancelledBy ?? null,
          request.cancelledAt ?? null,
          request.cancellationReason ?? null,
          request.updatedAt,
          request.id,
          request.tenantId,
          request.version,
        ],
      );

      if (updateRes.rowCount === 0) {
        throw new TransportRequestDomainError(
          `TransportRequest optimistic lock conflict for id ${request.id} (version ${request.version})`,
        );
      }
    }
  }

  async saveVersion(version: TransportRequestVersion, client?: PoolClient): Promise<void> {
    const runner = this.getRunner(client);

    await runner.query(
      `INSERT INTO transport.transport_request_versions (
         id, tenant_id, transport_request_id, version_no,
         requested_pickup_at, requested_arrival_at,
         pickup_location_id, destination_location_id,
         change_summary, created_by, payload_snapshot, created_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb, $12)`,
      [
        version.id,
        version.tenantId,
        version.transportRequestId,
        version.versionNo,
        version.requestedPickupAt,
        version.requestedArrivalAt ?? null,
        version.pickupLocationId ?? null,
        version.destinationLocationId ?? null,
        version.changeSummary ?? null,
        version.createdBy ?? null,
        JSON.stringify(version.payloadSnapshot),
        version.createdAt,
      ],
    );

    for (const passenger of version.passengers) {
      await runner.query(
        `INSERT INTO transport.requested_passengers (
           id, tenant_id, request_version_id, employee_id,
           pickup_location_id, destination_location_id, special_requirements, created_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8)`,
        [
          passenger.id,
          passenger.tenantId,
          passenger.requestVersionId,
          passenger.employeeId,
          passenger.pickupLocationId ?? null,
          passenger.destinationLocationId ?? null,
          JSON.stringify(passenger.specialRequirements),
          passenger.createdAt,
        ],
      );
    }

    for (const change of version.changes) {
      await runner.query(
        `INSERT INTO transport.request_version_changes (
           id, tenant_id, request_version_id, field_path, old_value, new_value, created_at
         ) VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7)`,
        [
          change.id,
          change.tenantId,
          change.requestVersionId,
          change.fieldPath,
          change.oldValue !== undefined ? JSON.stringify(change.oldValue) : null,
          change.newValue !== undefined ? JSON.stringify(change.newValue) : null,
          change.createdAt,
        ],
      );
    }
  }

  async findById(
    id: string,
    scopedClientCompanyId?: string,
    client?: PoolClient,
  ): Promise<TransportRequest | null> {
    const runner = this.getRunner(client);
    const values: unknown[] = [id];
    let companyFilter = '';

    if (scopedClientCompanyId) {
      companyFilter = 'AND client_company_id = $2';
      values.push(scopedClientCompanyId);
    }

    const res = await runner.query<TransportRequestRow>(
      `SELECT id, tenant_id, client_company_id, current_version_no, status,
              submitted_by, submitted_at, confirmed_by, confirmed_at,
              rejected_by, rejected_at, rejection_reason,
              cancelled_by, cancelled_at, cancellation_reason,
              version, created_at, updated_at
       FROM transport.transport_requests
       WHERE id = $1 ${companyFilter}`,
      values,
    );

    if (res.rows.length === 0) {
      return null;
    }

    return this.mapToRequest(res.rows[0]);
  }

  async list(
    filter?: ListTransportRequestsFilter,
    client?: PoolClient,
  ): Promise<{ items: TransportRequest[]; total: number }> {
    const runner = this.getRunner(client);
    const conditions: string[] = [];
    const values: unknown[] = [];
    let idx = 1;

    if (filter?.clientCompanyId) {
      conditions.push(`client_company_id = $${idx++}`);
      values.push(filter.clientCompanyId);
    }

    if (filter?.status) {
      conditions.push(`status = $${idx++}`);
      values.push(filter.status);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const countRes = await runner.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM transport.transport_requests ${whereClause}`,
      values,
    );
    const total = Number.parseInt(countRes.rows[0]?.count ?? '0', 10);

    const limit = filter?.limit ?? 50;
    const offset = filter?.offset ?? 0;

    const query = `
      SELECT id, tenant_id, client_company_id, current_version_no, status,
             submitted_by, submitted_at, confirmed_by, confirmed_at,
             rejected_by, rejected_at, rejection_reason,
             cancelled_by, cancelled_at, cancellation_reason,
             version, created_at, updated_at
      FROM transport.transport_requests
      ${whereClause}
      ORDER BY created_at DESC
      LIMIT $${idx++} OFFSET $${idx++}
    `;

    values.push(limit, offset);
    const rowsRes = await runner.query<TransportRequestRow>(query, values);

    return {
      items: rowsRes.rows.map((row) => this.mapToRequest(row)),
      total,
    };
  }

  async findVersion(
    requestId: string,
    versionNo: number,
    client?: PoolClient,
  ): Promise<TransportRequestVersion | null> {
    const runner = this.getRunner(client);
    const res = await runner.query<TransportRequestVersionRow>(
      `SELECT id, tenant_id, transport_request_id, version_no,
              requested_pickup_at, requested_arrival_at,
              pickup_location_id, destination_location_id,
              change_summary, created_by, payload_snapshot, created_at
       FROM transport.transport_request_versions
       WHERE transport_request_id = $1 AND version_no = $2`,
      [requestId, versionNo],
    );

    if (res.rows.length === 0) {
      return null;
    }

    const row = res.rows[0];
    const [passengers, changes] = await Promise.all([
      this.listPassengers(row.id, client),
      this.listVersionChanges(row.id, client),
    ]);

    return this.mapToVersion(row, passengers, changes);
  }

  async listVersions(
    requestId: string,
    client?: PoolClient,
  ): Promise<TransportRequestVersion[]> {
    const runner = this.getRunner(client);
    const res = await runner.query<TransportRequestVersionRow>(
      `SELECT id, tenant_id, transport_request_id, version_no,
              requested_pickup_at, requested_arrival_at,
              pickup_location_id, destination_location_id,
              change_summary, created_by, payload_snapshot, created_at
       FROM transport.transport_request_versions
       WHERE transport_request_id = $1
       ORDER BY version_no ASC`,
      [requestId],
    );

    const versions: TransportRequestVersion[] = [];
    for (const row of res.rows) {
      const [passengers, changes] = await Promise.all([
        this.listPassengers(row.id, client),
        this.listVersionChanges(row.id, client),
      ]);
      versions.push(this.mapToVersion(row, passengers, changes));
    }

    return versions;
  }

  async listVersionChanges(
    requestVersionId: string,
    client?: PoolClient,
  ): Promise<RequestVersionChangeRecord[]> {
    const runner = this.getRunner(client);
    const res = await runner.query<RequestVersionChangeRow>(
      `SELECT id, tenant_id, request_version_id, field_path, old_value, new_value, created_at
       FROM transport.request_version_changes
       WHERE request_version_id = $1
       ORDER BY field_path ASC`,
      [requestVersionId],
    );

    return res.rows.map((row) => ({
      id: row.id,
      tenantId: row.tenant_id,
      requestVersionId: row.request_version_id,
      fieldPath: row.field_path,
      oldValue: row.old_value,
      newValue: row.new_value,
      createdAt: new Date(row.created_at),
    }));
  }

  private async listPassengers(
    requestVersionId: string,
    client?: PoolClient,
  ): Promise<RequestedPassengerRecord[]> {
    const runner = this.getRunner(client);
    const res = await runner.query<RequestedPassengerRow>(
      `SELECT id, tenant_id, request_version_id, employee_id,
              pickup_location_id, destination_location_id, special_requirements, created_at
       FROM transport.requested_passengers
       WHERE request_version_id = $1
       ORDER BY created_at ASC`,
      [requestVersionId],
    );

    return res.rows.map((row) => ({
      id: row.id,
      tenantId: row.tenant_id,
      requestVersionId: row.request_version_id,
      employeeId: row.employee_id,
      pickupLocationId: row.pickup_location_id ?? undefined,
      destinationLocationId: row.destination_location_id ?? undefined,
      specialRequirements:
        typeof row.special_requirements === 'string'
          ? JSON.parse(row.special_requirements)
          : (row.special_requirements ?? {}),
      createdAt: new Date(row.created_at),
    }));
  }

  private mapToRequest(row: TransportRequestRow): TransportRequest {
    const props: TransportRequestProps = {
      id: row.id,
      tenantId: row.tenant_id,
      clientCompanyId: row.client_company_id,
      currentVersionNo: Number(row.current_version_no),
      status: row.status,
      submittedBy: row.submitted_by ?? undefined,
      submittedAt: row.submitted_at ? new Date(row.submitted_at) : undefined,
      confirmedBy: row.confirmed_by ?? undefined,
      confirmedAt: row.confirmed_at ? new Date(row.confirmed_at) : undefined,
      rejectedBy: row.rejected_by ?? undefined,
      rejectedAt: row.rejected_at ? new Date(row.rejected_at) : undefined,
      rejectionReason: row.rejection_reason ?? undefined,
      cancelledBy: row.cancelled_by ?? undefined,
      cancelledAt: row.cancelled_at ? new Date(row.cancelled_at) : undefined,
      cancellationReason: row.cancellation_reason ?? undefined,
      version: Number(row.version),
      createdAt: new Date(row.created_at),
      updatedAt: new Date(row.updated_at),
    };
    return TransportRequest.reconstitute(props);
  }

  private mapToVersion(
    row: TransportRequestVersionRow,
    passengers: RequestedPassengerRecord[],
    changes: RequestVersionChangeRecord[],
  ): TransportRequestVersion {
    const snapshot =
      typeof row.payload_snapshot === 'string'
        ? JSON.parse(row.payload_snapshot)
        : (row.payload_snapshot ?? {});

    const props: TransportRequestVersionProps = {
      id: row.id,
      tenantId: row.tenant_id,
      transportRequestId: row.transport_request_id,
      versionNo: Number(row.version_no),
      requestedPickupAt: new Date(row.requested_pickup_at),
      requestedArrivalAt: row.requested_arrival_at
        ? new Date(row.requested_arrival_at)
        : undefined,
      pickupLocationId: row.pickup_location_id ?? undefined,
      destinationLocationId: row.destination_location_id ?? undefined,
      changeSummary: row.change_summary ?? undefined,
      createdBy: row.created_by ?? undefined,
      payloadSnapshot: snapshot,
      passengers,
      changes,
      createdAt: new Date(row.created_at),
    };
    return TransportRequestVersion.reconstitute(props);
  }
}
