import { Inject, Injectable } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { POSTGRES_POOL } from '../../../common/database/database.module';
import { PostgresOutboxRepository } from '../../outbox/infrastructure/postgres-outbox.repository';
import { buildCsvDocument } from '../domain/integrations-reporting.utils';

export interface DailyOperationalKpiDto {
  kpiDate: string;
  clientCompanyId?: string;
  tripsPlanned: number;
  tripsCompleted: number;
  tripsCancelled: number;
  passengersExpected: number;
  passengersNoShow: number;
  emergenciesTriggered: number;
  activeVehicles: number;
  refreshedAt: string;
}

export interface FinancialKpiSnapshotDto {
  snapshotDate: string;
  clientCompanyId?: string;
  currencyCode: string;
  billedAmount: string;
  receivedAmount: string;
  pendingAmount: string;
  disputedAmount: string;
  invoiceCount: number;
  refreshedAt: string;
}

export interface ExportJobDto {
  id: string;
  tenantId: string;
  exportType: 'OPERATIONAL_TRIPS' | 'FINANCIAL_INVOICES' | 'TENANT_PORTABILITY';
  format: 'CSV' | 'JSON' | 'PDF_SUMMARY';
  scopeClientCompanyId?: string;
  status: 'PENDING' | 'COMPLETED' | 'FAILED';
  rowCount: number;
  contentSha256?: string;
  contentText?: string;
  completedAt?: string;
  createdAt: string;
}

export class ExportScopeDeniedError extends Error {
  public readonly code = 'EXPORT_SCOPE_DENIED';

  constructor(message = 'Requested export scope exceeds caller authorization') {
    super(message);
    this.name = 'ExportScopeDeniedError';
  }
}

function toUuidOrNull(val?: string | null): string | null {
  if (!val) return null;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val)
    ? val
    : null;
}

@Injectable()
export class ReportingService {
  constructor(
    @Inject(POSTGRES_POOL)
    private readonly pool: Pool,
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

  /**
   * Atualiza projeções materializadas dedicadas em `reporting.*` para desacoplar
   * dashboards e API pública v1 do banco operacional transacional (Gate M13).
   */
  async refreshProjections(
    tenantId: string,
    snapshotDateIso: string,
    clientCompanyId?: string,
  ): Promise<{
    operational: DailyOperationalKpiDto;
    financial: FinancialKpiSnapshotDto;
  }> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const kpiDate = snapshotDateIso.slice(0, 10);
      const companyFilterParams: unknown[] = [];
      let companyTripWhere = '';
      let companyInvoiceWhere = '';
      if (clientCompanyId) {
        companyFilterParams.push(clientCompanyId);
        companyTripWhere = `AND client_company_id = $1`;
        companyInvoiceWhere = `AND client_company_id = $1`;
      }

      const tripsAgg = await client.query<{
        planned: string;
        completed: string;
        cancelled: string;
      }>(
        `SELECT
           COUNT(*)::text AS planned,
           COUNT(*) FILTER (WHERE status = 'COMPLETED')::text AS completed,
           COUNT(*) FILTER (WHERE status = 'CANCELLED')::text AS cancelled
         FROM transport.trips
         WHERE 1=1 ${companyTripWhere}`,
        companyFilterParams,
      );

      const paxAgg = await client.query<{ expected: string; no_show: string }>(
        `SELECT
           COUNT(*)::text AS expected,
           COUNT(*) FILTER (WHERE tp.status = 'NO_SHOW')::text AS no_show
         FROM transport.trip_passengers tp
         JOIN transport.trips t ON t.tenant_id = tp.tenant_id AND t.id = tp.trip_id
         WHERE 1=1 ${clientCompanyId ? 'AND t.client_company_id = $1' : ''}`,
        companyFilterParams,
      );

      const emergAgg = await client.query<{ cnt: string }>(
        `SELECT COUNT(*)::text AS cnt FROM safety.emergencies`,
      );

      const vehAgg = await client.query<{ cnt: string }>(
        `SELECT COUNT(*)::text AS cnt FROM fleet.vehicles WHERE status = 'ACTIVE' AND operational_status = 'AVAILABLE'`,
      );

      const now = new Date();
      const opsRow = {
        tripsPlanned: Number(tripsAgg.rows[0]?.planned ?? 0),
        tripsCompleted: Number(tripsAgg.rows[0]?.completed ?? 0),
        tripsCancelled: Number(tripsAgg.rows[0]?.cancelled ?? 0),
        passengersExpected: Number(paxAgg.rows[0]?.expected ?? 0),
        passengersNoShow: Number(paxAgg.rows[0]?.no_show ?? 0),
        emergenciesTriggered: Number(emergAgg.rows[0]?.cnt ?? 0),
        activeVehicles: Number(vehAgg.rows[0]?.cnt ?? 0),
      };

      await client.query(
        `DELETE FROM reporting.daily_operational_kpis
         WHERE kpi_date = $1::date
           AND COALESCE(client_company_id, '00000000-0000-0000-0000-000000000000'::uuid)
               = COALESCE($2::uuid, '00000000-0000-0000-0000-000000000000'::uuid)`,
        [kpiDate, clientCompanyId ?? null],
      );

      await client.query(
        `INSERT INTO reporting.daily_operational_kpis (
           id, tenant_id, kpi_date, client_company_id,
           trips_planned, trips_completed, trips_cancelled,
           passengers_expected, passengers_no_show, emergencies_triggered,
           active_vehicles, refreshed_at
         ) VALUES ($1,$2,$3::date,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
        [
          randomUUID(),
          tenantId,
          kpiDate,
          clientCompanyId ?? null,
          opsRow.tripsPlanned,
          opsRow.tripsCompleted,
          opsRow.tripsCancelled,
          opsRow.passengersExpected,
          opsRow.passengersNoShow,
          opsRow.emergenciesTriggered,
          opsRow.activeVehicles,
          now,
        ],
      );

      const finAgg = await client.query<{
        billed: string;
        received: string;
        invoice_count: string;
      }>(
        `SELECT
           COALESCE(SUM(i.total) FILTER (WHERE i.status <> 'CANCELLED'), 0)::numeric(19,4)::text AS billed,
           COALESCE(SUM(pa.allocated_amount), 0)::numeric(19,4)::text AS received,
           COUNT(DISTINCT i.id) FILTER (WHERE i.status <> 'CANCELLED')::text AS invoice_count
         FROM billing.invoices i
         LEFT JOIN billing.payment_allocations pa
           ON pa.tenant_id = i.tenant_id AND pa.invoice_id = i.id
         WHERE 1=1 ${companyInvoiceWhere}`,
        companyFilterParams,
      );

      const dispAgg = await client.query<{ disputed: string }>(
        `SELECT COALESCE(SUM(bi.amount), 0)::numeric(19,4)::text AS disputed
         FROM billing.billing_items bi
         JOIN billing.pre_invoices pi ON pi.tenant_id = bi.tenant_id AND pi.id = bi.pre_invoice_id
         JOIN billing.billing_cycles bc ON bc.tenant_id = pi.tenant_id AND bc.id = pi.billing_cycle_id
         WHERE bi.status = 'DISPUTED' ${clientCompanyId ? 'AND bc.client_company_id = $1' : ''}`,
        companyFilterParams,
      );

      const billed = finAgg.rows[0]?.billed ?? '0.0000';
      const received = finAgg.rows[0]?.received ?? '0.0000';
      const disputed = dispAgg.rows[0]?.disputed ?? '0.0000';
      const invoiceCount = Number(finAgg.rows[0]?.invoice_count ?? 0);

      // Cálculo exato no PostgreSQL numeric(19,4)
      const pendingRes = await client.query<{ pending: string }>(
        `SELECT GREATEST(0, ($1::numeric(19,4) - $2::numeric(19,4)))::numeric(19,4)::text AS pending`,
        [billed, received],
      );
      const pending = pendingRes.rows[0]?.pending ?? '0.0000';

      await client.query(
        `DELETE FROM reporting.financial_kpi_snapshots
         WHERE snapshot_date = $1::date
           AND currency_code = 'BRL'
           AND COALESCE(client_company_id, '00000000-0000-0000-0000-000000000000'::uuid)
               = COALESCE($2::uuid, '00000000-0000-0000-0000-000000000000'::uuid)`,
        [kpiDate, clientCompanyId ?? null],
      );

      await client.query(
        `INSERT INTO reporting.financial_kpi_snapshots (
           id, tenant_id, snapshot_date, client_company_id, currency_code,
           billed_amount, received_amount, pending_amount, disputed_amount,
           invoice_count, refreshed_at
         ) VALUES ($1,$2,$3::date,$4,'BRL',$5,$6,$7,$8,$9,$10)`,
        [
          randomUUID(),
          tenantId,
          kpiDate,
          clientCompanyId ?? null,
          billed,
          received,
          pending,
          disputed,
          invoiceCount,
          now,
        ],
      );

      return {
        operational: {
          kpiDate,
          clientCompanyId,
          ...opsRow,
          refreshedAt: now.toISOString(),
        },
        financial: {
          snapshotDate: kpiDate,
          clientCompanyId,
          currencyCode: 'BRL',
          billedAmount: billed,
          receivedAmount: received,
          pendingAmount: pending,
          disputedAmount: disputed,
          invoiceCount,
          refreshedAt: now.toISOString(),
        },
      };
    });
  }

  /**
   * Lê apenas das projeções materializadas (não consulta tabelas operacionais quentes).
   */
  async getKpiProjections(
    tenantId: string,
    clientCompanyId?: string,
  ): Promise<{
    operational: DailyOperationalKpiDto[];
    financial: FinancialKpiSnapshotDto[];
  }> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const params: unknown[] = [];
      const whereCompany = clientCompanyId
        ? ((params.push(clientCompanyId)), 'WHERE client_company_id = $1')
        : '';

      const opsRes = await client.query<{
        kpi_date: Date;
        client_company_id: string | null;
        trips_planned: number;
        trips_completed: number;
        trips_cancelled: number;
        passengers_expected: number;
        passengers_no_show: number;
        emergencies_triggered: number;
        active_vehicles: number;
        refreshed_at: Date;
      }>(
        `SELECT * FROM reporting.daily_operational_kpis ${whereCompany} ORDER BY kpi_date DESC LIMIT 30`,
        params,
      );

      const finRes = await client.query<{
        snapshot_date: Date;
        client_company_id: string | null;
        currency_code: string;
        billed_amount: string;
        received_amount: string;
        pending_amount: string;
        disputed_amount: string;
        invoice_count: number;
        refreshed_at: Date;
      }>(
        `SELECT * FROM reporting.financial_kpi_snapshots ${whereCompany} ORDER BY snapshot_date DESC LIMIT 30`,
        params,
      );

      return {
        operational: opsRes.rows.map((r) => ({
          kpiDate: new Date(r.kpi_date).toISOString().slice(0, 10),
          clientCompanyId: r.client_company_id ?? undefined,
          tripsPlanned: Number(r.trips_planned),
          tripsCompleted: Number(r.trips_completed),
          tripsCancelled: Number(r.trips_cancelled),
          passengersExpected: Number(r.passengers_expected),
          passengersNoShow: Number(r.passengers_no_show),
          emergenciesTriggered: Number(r.emergencies_triggered),
          activeVehicles: Number(r.active_vehicles),
          refreshedAt: new Date(r.refreshed_at).toISOString(),
        })),
        financial: finRes.rows.map((r) => ({
          snapshotDate: new Date(r.snapshot_date).toISOString().slice(0, 10),
          clientCompanyId: r.client_company_id ?? undefined,
          currencyCode: r.currency_code,
          billedAmount: r.billed_amount,
          receivedAmount: r.received_amount,
          pendingAmount: r.pending_amount,
          disputedAmount: r.disputed_amount,
          invoiceCount: Number(r.invoice_count),
          refreshedAt: new Date(r.refreshed_at).toISOString(),
        })),
      };
    });
  }

  /**
   * Executa exportação CSV/JSON escopada respeitando estritamente o gate `client_company_id`.
   */
  async createScopedExport(
    tenantId: string,
    dto: {
      exportType: 'OPERATIONAL_TRIPS' | 'FINANCIAL_INVOICES';
      format: 'CSV' | 'JSON' | 'PDF_SUMMARY';
      scopeClientCompanyId?: string;
    },
    actorId = 'system',
    actingClientCompanyId?: string,
  ): Promise<ExportJobDto> {
    if (
      actingClientCompanyId &&
      dto.scopeClientCompanyId &&
      dto.scopeClientCompanyId !== actingClientCompanyId
    ) {
      throw new ExportScopeDeniedError();
    }
    const effectiveCompanyId = actingClientCompanyId ?? dto.scopeClientCompanyId;

    return this.withTenantTransaction(tenantId, async (client) => {
      let headers: string[] = [];
      let rows: Array<Record<string, unknown>> = [];

      if (dto.exportType === 'OPERATIONAL_TRIPS') {
        headers = ['trip_id', 'client_company_id', 'status', 'planned_start_at', 'planned_end_at'];
        const params: unknown[] = [];
        const where = effectiveCompanyId
          ? ((params.push(effectiveCompanyId)), 'WHERE client_company_id = $1')
          : '';
        const res = await client.query<{
          id: string;
          client_company_id: string | null;
          status: string;
          planned_start_at: Date;
          planned_end_at: Date;
        }>(
          `SELECT id, client_company_id, status, planned_start_at, planned_end_at
           FROM transport.trips ${where} ORDER BY planned_start_at ASC`,
          params,
        );
        rows = res.rows.map((r) => ({
          trip_id: r.id,
          client_company_id: r.client_company_id ?? '',
          status: r.status,
          planned_start_at: new Date(r.planned_start_at).toISOString(),
          planned_end_at: new Date(r.planned_end_at).toISOString(),
        }));
      } else {
        headers = ['invoice_id', 'invoice_number', 'client_company_id', 'status', 'total', 'currency_code'];
        const params: unknown[] = [];
        const where = effectiveCompanyId
          ? ((params.push(effectiveCompanyId)), 'WHERE client_company_id = $1')
          : '';
        const res = await client.query<{
          id: string;
          invoice_number: string | null;
          client_company_id: string;
          status: string;
          total: string;
          currency_code: string;
        }>(
          `SELECT id, invoice_number, client_company_id, status, total, currency_code
           FROM billing.invoices ${where} ORDER BY created_at ASC`,
          params,
        );
        rows = res.rows.map((r) => ({
          invoice_id: r.id,
          invoice_number: r.invoice_number ?? '',
          client_company_id: r.client_company_id,
          status: r.status,
          total: r.total,
          currency_code: r.currency_code,
        }));
      }

      let contentText = '';
      let contentSha256 = '';
      if (dto.format === 'CSV') {
        const built = buildCsvDocument(headers, rows);
        contentText = built.csv;
        contentSha256 = built.sha256;
      } else if (dto.format === 'JSON') {
        contentText = JSON.stringify({ exportType: dto.exportType, rows });
        contentSha256 = createHash('sha256').update(contentText, 'utf8').digest('hex');
      } else {
        contentText = `PDF_SUMMARY|type=${dto.exportType}|rows=${rows.length}|scope=${effectiveCompanyId ?? 'TENANT'}`;
        contentSha256 = createHash('sha256').update(contentText, 'utf8').digest('hex');
      }

      const now = new Date();
      const jobId = randomUUID();
      await client.query(
        `INSERT INTO reporting.export_jobs (
           id, tenant_id, export_type, format, scope_client_company_id,
           status, row_count, content_sha256, content_text, requested_by, completed_at, created_at
         ) VALUES ($1,$2,$3,$4,$5,'COMPLETED',$6,$7,$8,$9,$10,$10)`,
        [
          jobId,
          tenantId,
          dto.exportType,
          dto.format,
          effectiveCompanyId ?? null,
          rows.length,
          contentSha256,
          contentText,
          toUuidOrNull(actorId),
          now,
        ],
      );

      await client.query(
        `INSERT INTO audit.audit_records (
           tenant_id, actor_type, actor_id, action, resource_type, resource_id, after_state
         ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
        [
          tenantId,
          'USER',
          toUuidOrNull(actorId),
          'REPORT_EXPORT_GENERATED',
          'ExportJob',
          jobId,
          JSON.stringify({
            exportType: dto.exportType,
            format: dto.format,
            scopeClientCompanyId: effectiveCompanyId ?? null,
            rowCount: rows.length,
            contentSha256,
          }),
        ],
      );

      return {
        id: jobId,
        tenantId,
        exportType: dto.exportType,
        format: dto.format,
        scopeClientCompanyId: effectiveCompanyId,
        status: 'COMPLETED',
        rowCount: rows.length,
        contentSha256,
        contentText,
        completedAt: now.toISOString(),
        createdAt: now.toISOString(),
      };
    });
  }

  /**
   * Pacote completo de portabilidade LGPD do tenant (Gate M13) com checksum SHA-256 e RLS real.
   */
  async exportTenantPortabilityBundle(
    tenantId: string,
    actorId = 'system',
  ): Promise<ExportJobDto> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const [clients, vehicles, trips, contracts, invoices] = await Promise.all([
        client.query(`SELECT id, legal_name, tax_id, status FROM crm.client_companies ORDER BY created_at ASC`),
        client.query(`SELECT id, fleet_code, plate, category, capacity, status FROM fleet.vehicles ORDER BY created_at ASC`),
        client.query(`SELECT id, client_company_id, status, planned_start_at, planned_end_at FROM transport.trips ORDER BY created_at ASC`),
        client.query(`SELECT id, client_company_id, contract_number, title, status FROM crm.contracts ORDER BY created_at ASC`),
        client.query(`SELECT id, client_company_id, invoice_number, status, total, currency_code FROM billing.invoices ORDER BY created_at ASC`),
      ]);

      const now = new Date();
      const bundle = {
        schemaVersion: '1.0',
        exportedAt: now.toISOString(),
        tenantId,
        datasets: {
          clientCompanies: clients.rows,
          vehicles: vehicles.rows,
          trips: trips.rows,
          contracts: contracts.rows,
          invoices: invoices.rows,
        },
      };
      const contentText = JSON.stringify(bundle);
      const contentSha256 = createHash('sha256').update(contentText, 'utf8').digest('hex');
      const totalRows =
        clients.rows.length +
        vehicles.rows.length +
        trips.rows.length +
        contracts.rows.length +
        invoices.rows.length;

      const jobId = randomUUID();
      await client.query(
        `INSERT INTO reporting.export_jobs (
           id, tenant_id, export_type, format, scope_client_company_id,
           status, row_count, content_sha256, content_text, requested_by, completed_at, created_at
         ) VALUES ($1,$2,'TENANT_PORTABILITY','JSON',NULL,'COMPLETED',$3,$4,$5,$6,$7,$7)`,
        [jobId, tenantId, totalRows, contentSha256, contentText, toUuidOrNull(actorId), now],
      );

      await this.outboxRepository.append(client, {
        eventId: randomUUID(),
        tenantId,
        aggregateType: 'ExportJob',
        aggregateId: jobId,
        aggregateVersion: 1,
        schemaVersion: 1,
        occurredAt: now,
        eventType: 'TenantPortabilityExportCompleted',
        payload: {
          exportJobId: jobId,
          rowCount: totalRows,
          contentSha256,
        },
      });

      await client.query(
        `INSERT INTO audit.audit_records (
           tenant_id, actor_type, actor_id, action, resource_type, resource_id, after_state
         ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
        [
          tenantId,
          'USER',
          toUuidOrNull(actorId),
          'TENANT_PORTABILITY_EXPORTED',
          'ExportJob',
          jobId,
          JSON.stringify({ rowCount: totalRows, contentSha256 }),
        ],
      );

      return {
        id: jobId,
        tenantId,
        exportType: 'TENANT_PORTABILITY',
        format: 'JSON',
        status: 'COMPLETED',
        rowCount: totalRows,
        contentSha256,
        contentText,
        completedAt: now.toISOString(),
        createdAt: now.toISOString(),
      };
    });
  }
}
