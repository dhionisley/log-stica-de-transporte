import { Inject, Injectable } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { POSTGRES_POOL } from '../../../common/database/database.module';
import type { IBillingRepository } from '../domain/billing.repository';
import type { BillableOperationalFact } from '../domain/billing.types';
import {
  BillingCycle,
  type BillingCycleStatus,
  type BillingDisputeRecord,
  type BillingDisputeStatus,
  type BillingItemRecord,
  type BillingItemStatus,
  type FinancialAdjustmentRecord,
  type FinancialAdjustmentType,
  type InvoiceItemRecord,
  type InvoiceRecord,
  type InvoiceStatus,
  type PreInvoiceRecord,
  type PreInvoiceStatus,
} from '../domain/billing-cycle.entity';

interface CycleRow {
  id: string;
  tenant_id: string;
  client_company_id: string;
  contract_id: string;
  period_start: Date;
  period_end: Date;
  status: BillingCycleStatus;
  generated_at: Date | null;
  version: string | number;
  created_by: string | null;
  created_at: Date;
  updated_at: Date;
}

interface PreInvoiceRow {
  id: string;
  tenant_id: string;
  billing_cycle_id: string;
  status: PreInvoiceStatus;
  subtotal: string;
  adjustments: string;
  total: string;
  currency_code: string;
  calculation_cutoff_at: Date;
  generated_at: Date;
  approved_by: string | null;
  approved_at: Date | null;
  version: string | number;
  created_at: Date;
  updated_at: Date;
}

interface BillingItemRow {
  id: string;
  tenant_id: string;
  pre_invoice_id: string;
  source_type: string;
  source_id: string;
  contract_version_id: string;
  billing_rule_id: string;
  description: string;
  quantity: string;
  unit: string;
  unit_price: string | null;
  amount: string;
  currency_code: string;
  calculation_snapshot: Record<string, unknown> | string;
  status: BillingItemStatus;
  created_at: Date;
  updated_at: Date;
}

interface DisputeRow {
  id: string;
  tenant_id: string;
  billing_item_id: string;
  opened_by: string | null;
  reason: string;
  status: BillingDisputeStatus;
  opened_at: Date;
  resolved_by: string | null;
  resolved_at: Date | null;
  resolution: string | null;
  version: string | number;
}

interface AdjustmentRow {
  id: string;
  tenant_id: string;
  pre_invoice_id: string | null;
  invoice_id: string | null;
  billing_item_id: string | null;
  adjustment_type: FinancialAdjustmentType;
  amount: string;
  currency_code: string;
  reason: string;
  authorized_by: string | null;
  created_at: Date;
}

interface InvoiceRow {
  id: string;
  tenant_id: string;
  client_company_id: string;
  contract_id: string;
  pre_invoice_id: string;
  invoice_number: string | null;
  status: InvoiceStatus;
  issued_at: Date | null;
  due_at: Date | null;
  subtotal: string;
  adjustments: string;
  total: string;
  currency_code: string;
  fiscal_provider: string | null;
  fiscal_external_id: string | null;
  version: string | number;
  created_by: string | null;
  created_at: Date;
  updated_at: Date;
}

interface InvoiceItemRow {
  id: string;
  tenant_id: string;
  invoice_id: string;
  billing_item_id: string;
  amount: string;
  created_at: Date;
}

interface TripFactRow {
  trip_id: string;
  client_company_id: string;
  occurred_at: Date;
  vehicle_category: string | null;
  transported_passengers: string;
  planned_distance_meters: string;
  duration_minutes: string;
}

function metersToKmString(metersStr: string): string {
  const meters = BigInt(Math.max(0, Number.parseInt(metersStr, 10) || 0));
  // meters / 1000 com 4 casas decimais = (meters * 10) em escala 10^4
  const scaled4 = meters * 10n;
  const intPart = scaled4 / 10_000n;
  const fracPart = (scaled4 % 10_000n).toString().padStart(4, '0');
  return `${intPart.toString()}.${fracPart}`;
}

@Injectable()
export class PostgresBillingRepository implements IBillingRepository {
  constructor(@Inject(POSTGRES_POOL) private readonly pool: Pool) {}

  private exec(client?: PoolClient): Pool | PoolClient {
    return client ?? this.pool;
  }

  private mapCycle(row: CycleRow): BillingCycle {
    return BillingCycle.reconstitute({
      id: row.id,
      tenantId: row.tenant_id,
      clientCompanyId: row.client_company_id,
      contractId: row.contract_id,
      periodStart: new Date(row.period_start),
      periodEnd: new Date(row.period_end),
      status: row.status,
      generatedAt: row.generated_at ? new Date(row.generated_at) : undefined,
      version: Number(row.version),
      createdBy: row.created_by ?? undefined,
      createdAt: new Date(row.created_at),
      updatedAt: new Date(row.updated_at),
    });
  }

  private mapPreInvoice(row: PreInvoiceRow): PreInvoiceRecord {
    return {
      id: row.id,
      tenantId: row.tenant_id,
      billingCycleId: row.billing_cycle_id,
      status: row.status,
      subtotal: row.subtotal,
      adjustments: row.adjustments,
      total: row.total,
      currencyCode: row.currency_code,
      calculationCutoffAt: new Date(row.calculation_cutoff_at),
      generatedAt: new Date(row.generated_at),
      approvedBy: row.approved_by ?? undefined,
      approvedAt: row.approved_at ? new Date(row.approved_at) : undefined,
      version: Number(row.version),
      createdAt: new Date(row.created_at),
      updatedAt: new Date(row.updated_at),
    };
  }

  private mapBillingItem(row: BillingItemRow): BillingItemRecord {
    return {
      id: row.id,
      tenantId: row.tenant_id,
      preInvoiceId: row.pre_invoice_id,
      sourceType: row.source_type,
      sourceId: row.source_id,
      contractVersionId: row.contract_version_id,
      billingRuleId: row.billing_rule_id,
      description: row.description,
      quantity: row.quantity,
      unit: row.unit,
      unitPrice: row.unit_price,
      amount: row.amount,
      currencyCode: row.currency_code,
      calculationSnapshot:
        typeof row.calculation_snapshot === 'string'
          ? (JSON.parse(row.calculation_snapshot) as Record<string, unknown>)
          : row.calculation_snapshot,
      status: row.status,
      createdAt: new Date(row.created_at),
      updatedAt: new Date(row.updated_at),
    };
  }

  private mapDispute(row: DisputeRow): BillingDisputeRecord {
    return {
      id: row.id,
      tenantId: row.tenant_id,
      billingItemId: row.billing_item_id,
      openedBy: row.opened_by ?? undefined,
      reason: row.reason,
      status: row.status,
      openedAt: new Date(row.opened_at),
      resolvedBy: row.resolved_by ?? undefined,
      resolvedAt: row.resolved_at ? new Date(row.resolved_at) : undefined,
      resolution: row.resolution ?? undefined,
      version: Number(row.version),
    };
  }

  private mapAdjustment(row: AdjustmentRow): FinancialAdjustmentRecord {
    return {
      id: row.id,
      tenantId: row.tenant_id,
      preInvoiceId: row.pre_invoice_id ?? undefined,
      invoiceId: row.invoice_id ?? undefined,
      billingItemId: row.billing_item_id ?? undefined,
      adjustmentType: row.adjustment_type,
      amount: row.amount,
      currencyCode: row.currency_code,
      reason: row.reason,
      authorizedBy: row.authorized_by ?? undefined,
      createdAt: new Date(row.created_at),
    };
  }

  private mapInvoice(row: InvoiceRow): InvoiceRecord {
    return {
      id: row.id,
      tenantId: row.tenant_id,
      clientCompanyId: row.client_company_id,
      contractId: row.contract_id,
      preInvoiceId: row.pre_invoice_id,
      invoiceNumber: row.invoice_number ?? undefined,
      status: row.status,
      issuedAt: row.issued_at ? new Date(row.issued_at) : undefined,
      dueAt: row.due_at ? new Date(row.due_at) : undefined,
      subtotal: row.subtotal,
      adjustments: row.adjustments,
      total: row.total,
      currencyCode: row.currency_code,
      fiscalProvider: row.fiscal_provider ?? undefined,
      fiscalExternalId: row.fiscal_external_id ?? undefined,
      version: Number(row.version),
      createdBy: row.created_by ?? undefined,
      createdAt: new Date(row.created_at),
      updatedAt: new Date(row.updated_at),
    };
  }

  async saveCycle(cycle: BillingCycle, client?: PoolClient): Promise<void> {
    await this.exec(client).query(
      `INSERT INTO billing.billing_cycles (
         id, tenant_id, client_company_id, contract_id, period_start, period_end,
         status, generated_at, version, created_by, created_at, updated_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
       ON CONFLICT (id) DO UPDATE SET
         status = EXCLUDED.status,
         generated_at = EXCLUDED.generated_at,
         version = billing.billing_cycles.version + 1,
         updated_at = EXCLUDED.updated_at`,
      [
        cycle.id,
        cycle.tenantId,
        cycle.clientCompanyId,
        cycle.contractId,
        cycle.periodStart,
        cycle.periodEnd,
        cycle.status,
        cycle.generatedAt ?? null,
        cycle.version,
        cycle.createdBy ?? null,
        cycle.createdAt,
        cycle.updatedAt,
      ],
    );
  }

  async findCycleById(id: string, client?: PoolClient): Promise<BillingCycle | null> {
    const res = await this.exec(client).query<CycleRow>(
      `SELECT * FROM billing.billing_cycles WHERE id = $1`,
      [id],
    );
    return res.rows[0] ? this.mapCycle(res.rows[0]) : null;
  }

  async findCycleByContractAndPeriod(
    contractId: string,
    periodStart: Date,
    periodEnd: Date,
    client?: PoolClient,
  ): Promise<BillingCycle | null> {
    const res = await this.exec(client).query<CycleRow>(
      `SELECT * FROM billing.billing_cycles
       WHERE contract_id = $1 AND period_start = $2 AND period_end = $3`,
      [contractId, periodStart, periodEnd],
    );
    return res.rows[0] ? this.mapCycle(res.rows[0]) : null;
  }

  async loadBillableTripFacts(
    clientCompanyId: string,
    periodStart: Date,
    periodEnd: Date,
    client?: PoolClient,
  ): Promise<BillableOperationalFact[]> {
    const res = await this.exec(client).query<TripFactRow>(
      `SELECT
         t.id AS trip_id,
         t.client_company_id,
         t.planned_start_at AS occurred_at,
         v.category AS vehicle_category,
         COALESCE(COUNT(tp.id) FILTER (WHERE tp.status NOT IN ('CANCELLED', 'NO_SHOW')), 0)::text AS transported_passengers,
         COALESCE(rp.distance_meters, 0)::text AS planned_distance_meters,
         GREATEST(
           1,
           ROUND(
             EXTRACT(
               EPOCH FROM (
                 COALESCE(t.actual_end_at, t.planned_end_at) -
                 COALESCE(t.actual_start_at, t.planned_start_at)
               )
             ) / 60.0
           )
         )::text AS duration_minutes
       FROM transport.trips t
       LEFT JOIN transport.trip_passengers tp
         ON tp.tenant_id = t.tenant_id AND tp.trip_id = t.id
       LEFT JOIN transport.vehicle_assignments va
         ON va.tenant_id = t.tenant_id AND va.id = t.current_vehicle_assignment_id
       LEFT JOIN fleet.vehicles v
         ON v.tenant_id = va.tenant_id AND v.id = va.vehicle_id
       LEFT JOIN transport.route_plans rp
         ON rp.tenant_id = t.tenant_id AND rp.id = t.route_plan_id
       WHERE t.client_company_id = $1
         AND t.status = 'COMPLETED'
         AND t.planned_start_at >= $2
         AND t.planned_start_at < $3
       GROUP BY t.id, t.client_company_id, t.planned_start_at, t.planned_end_at,
                t.actual_start_at, t.actual_end_at, v.category, rp.distance_meters
       ORDER BY t.planned_start_at ASC, t.id ASC`,
      [clientCompanyId, periodStart, periodEnd],
    );

    return res.rows.map((r) => ({
      sourceType: 'TRIP',
      sourceId: r.trip_id,
      occurredAt: new Date(r.occurred_at),
      clientCompanyId: r.client_company_id,
      vehicleCategory: r.vehicle_category ?? undefined,
      transportedPassengers: Number.parseInt(r.transported_passengers, 10) || 0,
      plannedDistanceKm: metersToKmString(r.planned_distance_meters),
      durationMinutes: Number.parseInt(r.duration_minutes, 10) || 1,
    }));
  }

  async savePreInvoice(preInvoice: PreInvoiceRecord, client?: PoolClient): Promise<void> {
    await this.exec(client).query(
      `INSERT INTO billing.pre_invoices (
         id, tenant_id, billing_cycle_id, status, subtotal, adjustments, total,
         currency_code, calculation_cutoff_at, generated_at, approved_by, approved_at,
         version, created_at, updated_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
       ON CONFLICT (id) DO UPDATE SET
         status = EXCLUDED.status,
         subtotal = EXCLUDED.subtotal,
         adjustments = EXCLUDED.adjustments,
         total = EXCLUDED.total,
         approved_by = EXCLUDED.approved_by,
         approved_at = EXCLUDED.approved_at,
         version = billing.pre_invoices.version + 1,
         updated_at = EXCLUDED.updated_at`,
      [
        preInvoice.id,
        preInvoice.tenantId,
        preInvoice.billingCycleId,
        preInvoice.status,
        preInvoice.subtotal,
        preInvoice.adjustments,
        preInvoice.total,
        preInvoice.currencyCode,
        preInvoice.calculationCutoffAt,
        preInvoice.generatedAt,
        preInvoice.approvedBy ?? null,
        preInvoice.approvedAt ?? null,
        preInvoice.version,
        preInvoice.createdAt,
        preInvoice.updatedAt,
      ],
    );
  }

  async findPreInvoiceById(id: string, client?: PoolClient): Promise<PreInvoiceRecord | null> {
    const res = await this.exec(client).query<PreInvoiceRow>(
      `SELECT * FROM billing.pre_invoices WHERE id = $1`,
      [id],
    );
    return res.rows[0] ? this.mapPreInvoice(res.rows[0]) : null;
  }

  async findPreInvoiceByCycleId(
    cycleId: string,
    client?: PoolClient,
  ): Promise<PreInvoiceRecord | null> {
    const res = await this.exec(client).query<PreInvoiceRow>(
      `SELECT * FROM billing.pre_invoices WHERE billing_cycle_id = $1`,
      [cycleId],
    );
    return res.rows[0] ? this.mapPreInvoice(res.rows[0]) : null;
  }

  async upsertBillingItemIdempotent(
    item: BillingItemRecord,
    client?: PoolClient,
  ): Promise<{ inserted: boolean; item: BillingItemRecord }> {
    const runner = this.exec(client);
    const ins = await runner.query<BillingItemRow>(
      `INSERT INTO billing.billing_items (
         id, tenant_id, pre_invoice_id, source_type, source_id,
         contract_version_id, billing_rule_id, description,
         quantity, unit, unit_price, amount, currency_code,
         calculation_snapshot, status, created_at, updated_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb,$15,$16,$17)
       ON CONFLICT (tenant_id, pre_invoice_id, source_type, source_id, billing_rule_id)
       DO NOTHING
       RETURNING *`,
      [
        item.id,
        item.tenantId,
        item.preInvoiceId,
        item.sourceType,
        item.sourceId,
        item.contractVersionId,
        item.billingRuleId,
        item.description,
        item.quantity,
        item.unit,
        item.unitPrice,
        item.amount,
        item.currencyCode,
        JSON.stringify(item.calculationSnapshot),
        item.status,
        item.createdAt,
        item.updatedAt,
      ],
    );

    if (ins.rows[0]) {
      return { inserted: true, item: this.mapBillingItem(ins.rows[0]) };
    }

    const existing = await runner.query<BillingItemRow>(
      `SELECT * FROM billing.billing_items
       WHERE pre_invoice_id = $1 AND source_type = $2 AND source_id = $3 AND billing_rule_id = $4`,
      [item.preInvoiceId, item.sourceType, item.sourceId, item.billingRuleId],
    );
    return { inserted: false, item: this.mapBillingItem(existing.rows[0]) };
  }

  async findBillingItemById(id: string, client?: PoolClient): Promise<BillingItemRecord | null> {
    const res = await this.exec(client).query<BillingItemRow>(
      `SELECT * FROM billing.billing_items WHERE id = $1`,
      [id],
    );
    return res.rows[0] ? this.mapBillingItem(res.rows[0]) : null;
  }

  async listBillingItems(
    preInvoiceId: string,
    client?: PoolClient,
  ): Promise<BillingItemRecord[]> {
    const res = await this.exec(client).query<BillingItemRow>(
      `SELECT * FROM billing.billing_items
       WHERE pre_invoice_id = $1
       ORDER BY created_at ASC, id ASC`,
      [preInvoiceId],
    );
    return res.rows.map((r) => this.mapBillingItem(r));
  }

  async updateBillingItemStatus(
    itemId: string,
    status: BillingItemStatus,
    now: Date,
    client?: PoolClient,
  ): Promise<void> {
    await this.exec(client).query(
      `UPDATE billing.billing_items SET status = $1, updated_at = $2 WHERE id = $3`,
      [status, now, itemId],
    );
  }

  async saveDispute(dispute: BillingDisputeRecord, client?: PoolClient): Promise<void> {
    await this.exec(client).query(
      `INSERT INTO billing.billing_disputes (
         id, tenant_id, billing_item_id, opened_by, reason, status,
         opened_at, resolved_by, resolved_at, resolution, version
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
       ON CONFLICT (id) DO UPDATE SET
         status = EXCLUDED.status,
         resolved_by = EXCLUDED.resolved_by,
         resolved_at = EXCLUDED.resolved_at,
         resolution = EXCLUDED.resolution,
         version = billing.billing_disputes.version + 1,
         updated_at = now()`,
      [
        dispute.id,
        dispute.tenantId,
        dispute.billingItemId,
        dispute.openedBy ?? null,
        dispute.reason,
        dispute.status,
        dispute.openedAt,
        dispute.resolvedBy ?? null,
        dispute.resolvedAt ?? null,
        dispute.resolution ?? null,
        dispute.version,
      ],
    );
  }

  async findDisputeById(id: string, client?: PoolClient): Promise<BillingDisputeRecord | null> {
    const res = await this.exec(client).query<DisputeRow>(
      `SELECT * FROM billing.billing_disputes WHERE id = $1`,
      [id],
    );
    return res.rows[0] ? this.mapDispute(res.rows[0]) : null;
  }

  async listDisputesForItem(
    itemId: string,
    client?: PoolClient,
  ): Promise<BillingDisputeRecord[]> {
    const res = await this.exec(client).query<DisputeRow>(
      `SELECT * FROM billing.billing_disputes WHERE billing_item_id = $1 ORDER BY opened_at ASC`,
      [itemId],
    );
    return res.rows.map((r) => this.mapDispute(r));
  }

  async appendAdjustment(
    adjustment: FinancialAdjustmentRecord,
    client?: PoolClient,
  ): Promise<void> {
    await this.exec(client).query(
      `INSERT INTO billing.financial_adjustments (
         id, tenant_id, pre_invoice_id, invoice_id, billing_item_id,
         adjustment_type, amount, currency_code, reason, authorized_by, created_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [
        adjustment.id,
        adjustment.tenantId,
        adjustment.preInvoiceId ?? null,
        adjustment.invoiceId ?? null,
        adjustment.billingItemId ?? null,
        adjustment.adjustmentType,
        adjustment.amount,
        adjustment.currencyCode,
        adjustment.reason,
        adjustment.authorizedBy ?? null,
        adjustment.createdAt,
      ],
    );
  }

  async listAdjustmentsForPreInvoice(
    preInvoiceId: string,
    client?: PoolClient,
  ): Promise<FinancialAdjustmentRecord[]> {
    const res = await this.exec(client).query<AdjustmentRow>(
      `SELECT * FROM billing.financial_adjustments
       WHERE pre_invoice_id = $1
       ORDER BY created_at ASC`,
      [preInvoiceId],
    );
    return res.rows.map((r) => this.mapAdjustment(r));
  }

  async saveInvoice(invoice: InvoiceRecord, client?: PoolClient): Promise<void> {
    await this.exec(client).query(
      `INSERT INTO billing.invoices (
         id, tenant_id, client_company_id, contract_id, pre_invoice_id,
         invoice_number, status, issued_at, due_at, subtotal, adjustments, total,
         currency_code, fiscal_provider, fiscal_external_id, version, created_by,
         created_at, updated_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)
       ON CONFLICT (id) DO UPDATE SET
         invoice_number = EXCLUDED.invoice_number,
         status = EXCLUDED.status,
         issued_at = EXCLUDED.issued_at,
         due_at = EXCLUDED.due_at,
         version = billing.invoices.version + 1,
         updated_at = EXCLUDED.updated_at`,
      [
        invoice.id,
        invoice.tenantId,
        invoice.clientCompanyId,
        invoice.contractId,
        invoice.preInvoiceId,
        invoice.invoiceNumber ?? null,
        invoice.status,
        invoice.issuedAt ?? null,
        invoice.dueAt ?? null,
        invoice.subtotal,
        invoice.adjustments,
        invoice.total,
        invoice.currencyCode,
        invoice.fiscalProvider ?? null,
        invoice.fiscalExternalId ?? null,
        invoice.version,
        invoice.createdBy ?? null,
        invoice.createdAt,
        invoice.updatedAt,
      ],
    );
  }

  async findInvoiceById(id: string, client?: PoolClient): Promise<InvoiceRecord | null> {
    const res = await this.exec(client).query<InvoiceRow>(
      `SELECT * FROM billing.invoices WHERE id = $1`,
      [id],
    );
    return res.rows[0] ? this.mapInvoice(res.rows[0]) : null;
  }

  async listInvoicesForPreInvoice(
    preInvoiceId: string,
    client?: PoolClient,
  ): Promise<InvoiceRecord[]> {
    const res = await this.exec(client).query<InvoiceRow>(
      `SELECT * FROM billing.invoices WHERE pre_invoice_id = $1 ORDER BY created_at ASC`,
      [preInvoiceId],
    );
    return res.rows.map((r) => this.mapInvoice(r));
  }

  async insertInvoiceItem(item: InvoiceItemRecord, client?: PoolClient): Promise<void> {
    await this.exec(client).query(
      `INSERT INTO billing.invoice_items (
         id, tenant_id, invoice_id, billing_item_id, amount, created_at
       ) VALUES ($1,$2,$3,$4,$5,$6)`,
      [item.id, item.tenantId, item.invoiceId, item.billingItemId, item.amount, item.createdAt],
    );
  }

  async listInvoiceItems(invoiceId: string, client?: PoolClient): Promise<InvoiceItemRecord[]> {
    const res = await this.exec(client).query<InvoiceItemRow>(
      `SELECT * FROM billing.invoice_items WHERE invoice_id = $1 ORDER BY created_at ASC`,
      [invoiceId],
    );
    return res.rows.map((r) => ({
      id: r.id,
      tenantId: r.tenant_id,
      invoiceId: r.invoice_id,
      billingItemId: r.billing_item_id,
      amount: r.amount,
      createdAt: new Date(r.created_at),
    }));
  }
}
