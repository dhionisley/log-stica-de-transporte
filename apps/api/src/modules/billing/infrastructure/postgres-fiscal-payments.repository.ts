import { Inject, Injectable } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { POSTGRES_POOL } from '../../../common/database/database.module';
import type { IFiscalPaymentsRepository } from '../domain/fiscal-payments.repository';
import type {
  ChargeRecord,
  ChargeStatus,
  FiscalDocumentRecord,
  FiscalDocumentStatus,
  PaymentAllocationRecord,
  PaymentRecord,
  PaymentStatus,
  ReconciliationMethod,
  ReconciliationRecord,
  ReconciliationStatus,
  WebhookReceiptRecord,
} from '../domain/fiscal-payments.types';
import type { PaymentChargeMethod } from '../domain/payment-provider.port';

interface FiscalDocRow {
  id: string;
  tenant_id: string;
  invoice_id: string;
  provider: string;
  idempotency_key: string;
  external_reference: string;
  document_number: string | null;
  status: FiscalDocumentStatus;
  payload_metadata: Record<string, unknown> | string;
  last_error: string | null;
  issued_at: Date | null;
  cancelled_at: Date | null;
  version: string | number;
  created_by: string | null;
  created_at: Date;
  updated_at: Date;
}

interface ChargeRow {
  id: string;
  tenant_id: string;
  invoice_id: string;
  provider: string;
  provider_charge_id: string | null;
  method: PaymentChargeMethod;
  status: ChargeStatus;
  amount: string;
  currency_code: string;
  payment_reference: string | null;
  expires_at: Date | null;
  paid_at: Date | null;
  version: string | number;
  created_at: Date;
  updated_at: Date;
}

interface PaymentRow {
  id: string;
  tenant_id: string;
  provider: string;
  provider_transaction_id: string;
  amount: string;
  currency_code: string;
  received_at: Date;
  status: PaymentStatus;
  raw_reference: string | null;
  created_at: Date;
  updated_at: Date;
}

interface AllocationRow {
  id: string;
  tenant_id: string;
  payment_id: string;
  charge_id: string;
  invoice_id: string;
  allocated_amount: string;
  created_at: Date;
}

interface ReconciliationRow {
  id: string;
  tenant_id: string;
  payment_id: string;
  charge_id: string | null;
  invoice_id: string | null;
  status: ReconciliationStatus;
  method: ReconciliationMethod;
  reconciled_by: string | null;
  reason: string | null;
  created_at: Date;
}

@Injectable()
export class PostgresFiscalPaymentsRepository implements IFiscalPaymentsRepository {
  constructor(@Inject(POSTGRES_POOL) private readonly pool: Pool) {}

  private exec(client?: PoolClient): Pool | PoolClient {
    return client ?? this.pool;
  }

  private mapFiscalDoc(row: FiscalDocRow): FiscalDocumentRecord {
    return {
      id: row.id,
      tenantId: row.tenant_id,
      invoiceId: row.invoice_id,
      provider: row.provider,
      idempotencyKey: row.idempotency_key,
      externalReference: row.external_reference,
      documentNumber: row.document_number ?? undefined,
      status: row.status,
      payloadMetadata:
        typeof row.payload_metadata === 'string'
          ? (JSON.parse(row.payload_metadata) as Record<string, unknown>)
          : (row.payload_metadata ?? {}),
      lastError: row.last_error ?? undefined,
      issuedAt: row.issued_at ? new Date(row.issued_at) : undefined,
      cancelledAt: row.cancelled_at ? new Date(row.cancelled_at) : undefined,
      version: Number(row.version),
      createdBy: row.created_by ?? undefined,
      createdAt: new Date(row.created_at),
      updatedAt: new Date(row.updated_at),
    };
  }

  private mapCharge(row: ChargeRow): ChargeRecord {
    return {
      id: row.id,
      tenantId: row.tenant_id,
      invoiceId: row.invoice_id,
      provider: row.provider,
      providerChargeId: row.provider_charge_id ?? undefined,
      method: row.method,
      status: row.status,
      amount: row.amount,
      currencyCode: row.currency_code,
      paymentReference: row.payment_reference ?? undefined,
      expiresAt: row.expires_at ? new Date(row.expires_at) : undefined,
      paidAt: row.paid_at ? new Date(row.paid_at) : undefined,
      version: Number(row.version),
      createdAt: new Date(row.created_at),
      updatedAt: new Date(row.updated_at),
    };
  }

  private mapPayment(row: PaymentRow): PaymentRecord {
    return {
      id: row.id,
      tenantId: row.tenant_id,
      provider: row.provider,
      providerTransactionId: row.provider_transaction_id,
      amount: row.amount,
      currencyCode: row.currency_code,
      receivedAt: new Date(row.received_at),
      status: row.status,
      rawReference: row.raw_reference ?? undefined,
      createdAt: new Date(row.created_at),
      updatedAt: new Date(row.updated_at),
    };
  }

  private mapAllocation(row: AllocationRow): PaymentAllocationRecord {
    return {
      id: row.id,
      tenantId: row.tenant_id,
      paymentId: row.payment_id,
      chargeId: row.charge_id,
      invoiceId: row.invoice_id,
      allocatedAmount: row.allocated_amount,
      createdAt: new Date(row.created_at),
    };
  }

  private mapReconciliation(row: ReconciliationRow): ReconciliationRecord {
    return {
      id: row.id,
      tenantId: row.tenant_id,
      paymentId: row.payment_id,
      chargeId: row.charge_id ?? undefined,
      invoiceId: row.invoice_id ?? undefined,
      status: row.status,
      method: row.method,
      reconciledBy: row.reconciled_by ?? undefined,
      reason: row.reason ?? undefined,
      createdAt: new Date(row.created_at),
    };
  }

  async saveFiscalDocument(doc: FiscalDocumentRecord, client?: PoolClient): Promise<void> {
    await this.exec(client).query(
      `INSERT INTO fiscal.fiscal_documents (
         id, tenant_id, invoice_id, provider, idempotency_key, external_reference,
         document_number, status, payload_metadata, last_error, issued_at, cancelled_at,
         version, created_by, created_at, updated_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10,$11,$12,$13,$14,$15,$16)
       ON CONFLICT (id) DO UPDATE SET
         document_number = EXCLUDED.document_number,
         status = EXCLUDED.status,
         payload_metadata = EXCLUDED.payload_metadata,
         last_error = EXCLUDED.last_error,
         issued_at = EXCLUDED.issued_at,
         cancelled_at = EXCLUDED.cancelled_at,
         version = fiscal.fiscal_documents.version + 1,
         updated_at = EXCLUDED.updated_at`,
      [
        doc.id,
        doc.tenantId,
        doc.invoiceId,
        doc.provider,
        doc.idempotencyKey,
        doc.externalReference,
        doc.documentNumber ?? null,
        doc.status,
        JSON.stringify(doc.payloadMetadata),
        doc.lastError ?? null,
        doc.issuedAt ?? null,
        doc.cancelledAt ?? null,
        doc.version,
        doc.createdBy ?? null,
        doc.createdAt,
        doc.updatedAt,
      ],
    );
  }

  async findFiscalDocumentByIdempotencyKey(
    idempotencyKey: string,
    client?: PoolClient,
  ): Promise<FiscalDocumentRecord | null> {
    const res = await this.exec(client).query<FiscalDocRow>(
      `SELECT * FROM fiscal.fiscal_documents WHERE idempotency_key = $1`,
      [idempotencyKey],
    );
    return res.rows[0] ? this.mapFiscalDoc(res.rows[0]) : null;
  }

  async findActiveFiscalDocumentForInvoice(
    invoiceId: string,
    client?: PoolClient,
  ): Promise<FiscalDocumentRecord | null> {
    const res = await this.exec(client).query<FiscalDocRow>(
      `SELECT * FROM fiscal.fiscal_documents
       WHERE invoice_id = $1 AND status NOT IN ('CANCELLED', 'REJECTED')
       ORDER BY created_at DESC
       LIMIT 1`,
      [invoiceId],
    );
    return res.rows[0] ? this.mapFiscalDoc(res.rows[0]) : null;
  }

  async updateInvoiceFiscalLink(
    invoiceId: string,
    provider: string,
    externalId: string,
    now: Date,
    client?: PoolClient,
  ): Promise<void> {
    await this.exec(client).query(
      `UPDATE billing.invoices
       SET fiscal_provider = $1, fiscal_external_id = $2, updated_at = $3
       WHERE id = $4`,
      [provider, externalId, now, invoiceId],
    );
  }

  async saveCharge(charge: ChargeRecord, client?: PoolClient): Promise<void> {
    await this.exec(client).query(
      `INSERT INTO billing.charges (
         id, tenant_id, invoice_id, provider, provider_charge_id, method,
         status, amount, currency_code, payment_reference, expires_at, paid_at,
         version, created_at, updated_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
       ON CONFLICT (id) DO UPDATE SET
         status = EXCLUDED.status,
         paid_at = EXCLUDED.paid_at,
         version = billing.charges.version + 1,
         updated_at = EXCLUDED.updated_at`,
      [
        charge.id,
        charge.tenantId,
        charge.invoiceId,
        charge.provider,
        charge.providerChargeId ?? null,
        charge.method,
        charge.status,
        charge.amount,
        charge.currencyCode,
        charge.paymentReference ?? null,
        charge.expiresAt ?? null,
        charge.paidAt ?? null,
        charge.version,
        charge.createdAt,
        charge.updatedAt,
      ],
    );
  }

  async findChargeById(id: string, client?: PoolClient): Promise<ChargeRecord | null> {
    const res = await this.exec(client).query<ChargeRow>(
      `SELECT * FROM billing.charges WHERE id = $1`,
      [id],
    );
    return res.rows[0] ? this.mapCharge(res.rows[0]) : null;
  }

  async findChargeByProviderId(
    provider: string,
    providerChargeId: string,
    client?: PoolClient,
  ): Promise<ChargeRecord | null> {
    const res = await this.exec(client).query<ChargeRow>(
      `SELECT * FROM billing.charges WHERE provider = $1 AND provider_charge_id = $2`,
      [provider, providerChargeId],
    );
    return res.rows[0] ? this.mapCharge(res.rows[0]) : null;
  }

  async listChargesForInvoice(invoiceId: string, client?: PoolClient): Promise<ChargeRecord[]> {
    const res = await this.exec(client).query<ChargeRow>(
      `SELECT * FROM billing.charges WHERE invoice_id = $1 ORDER BY created_at ASC`,
      [invoiceId],
    );
    return res.rows.map((r) => this.mapCharge(r));
  }

  async tryInsertWebhookReceipt(
    receipt: WebhookReceiptRecord,
    client?: PoolClient,
  ): Promise<{ inserted: boolean }> {
    const res = await this.exec(client).query<{ id: string }>(
      `INSERT INTO billing.provider_webhook_receipts (
         id, tenant_id, provider, provider_event_id, event_type,
         signature_verified, payload_hash, processed_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
       ON CONFLICT (tenant_id, provider, provider_event_id) DO NOTHING
       RETURNING id`,
      [
        receipt.id,
        receipt.tenantId,
        receipt.provider,
        receipt.providerEventId,
        receipt.eventType,
        receipt.signatureVerified,
        receipt.payloadHash,
        receipt.processedAt,
      ],
    );
    return { inserted: res.rows.length > 0 };
  }

  async upsertPaymentIdempotent(
    payment: PaymentRecord,
    client?: PoolClient,
  ): Promise<{ inserted: boolean; payment: PaymentRecord }> {
    const runner = this.exec(client);
    const ins = await runner.query<PaymentRow>(
      `INSERT INTO billing.payments (
         id, tenant_id, provider, provider_transaction_id, amount,
         currency_code, received_at, status, raw_reference, created_at, updated_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
       ON CONFLICT (tenant_id, provider, provider_transaction_id) DO NOTHING
       RETURNING *`,
      [
        payment.id,
        payment.tenantId,
        payment.provider,
        payment.providerTransactionId,
        payment.amount,
        payment.currencyCode,
        payment.receivedAt,
        payment.status,
        payment.rawReference ?? null,
        payment.createdAt,
        payment.updatedAt,
      ],
    );
    if (ins.rows[0]) {
      return { inserted: true, payment: this.mapPayment(ins.rows[0]) };
    }
    const existing = await runner.query<PaymentRow>(
      `SELECT * FROM billing.payments WHERE provider = $1 AND provider_transaction_id = $2`,
      [payment.provider, payment.providerTransactionId],
    );
    return { inserted: false, payment: this.mapPayment(existing.rows[0]) };
  }

  async findPaymentById(id: string, client?: PoolClient): Promise<PaymentRecord | null> {
    const res = await this.exec(client).query<PaymentRow>(
      `SELECT * FROM billing.payments WHERE id = $1`,
      [id],
    );
    return res.rows[0] ? this.mapPayment(res.rows[0]) : null;
  }

  async updatePaymentStatus(
    paymentId: string,
    status: PaymentStatus,
    now: Date,
    client?: PoolClient,
  ): Promise<void> {
    await this.exec(client).query(
      `UPDATE billing.payments SET status = $1, updated_at = $2 WHERE id = $3`,
      [status, now, paymentId],
    );
  }

  async insertAllocation(
    allocation: PaymentAllocationRecord,
    client?: PoolClient,
  ): Promise<void> {
    await this.exec(client).query(
      `INSERT INTO billing.payment_allocations (
         id, tenant_id, payment_id, charge_id, invoice_id, allocated_amount, created_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [
        allocation.id,
        allocation.tenantId,
        allocation.paymentId,
        allocation.chargeId,
        allocation.invoiceId,
        allocation.allocatedAmount,
        allocation.createdAt,
      ],
    );
  }

  async listAllocationsForPayment(
    paymentId: string,
    client?: PoolClient,
  ): Promise<PaymentAllocationRecord[]> {
    const res = await this.exec(client).query<AllocationRow>(
      `SELECT * FROM billing.payment_allocations WHERE payment_id = $1 ORDER BY created_at ASC`,
      [paymentId],
    );
    return res.rows.map((r) => this.mapAllocation(r));
  }

  async listAllocationsForInvoice(
    invoiceId: string,
    client?: PoolClient,
  ): Promise<PaymentAllocationRecord[]> {
    const res = await this.exec(client).query<AllocationRow>(
      `SELECT * FROM billing.payment_allocations WHERE invoice_id = $1 ORDER BY created_at ASC`,
      [invoiceId],
    );
    return res.rows.map((r) => this.mapAllocation(r));
  }

  async listAllocationsForCharge(
    chargeId: string,
    client?: PoolClient,
  ): Promise<PaymentAllocationRecord[]> {
    const res = await this.exec(client).query<AllocationRow>(
      `SELECT * FROM billing.payment_allocations WHERE charge_id = $1 ORDER BY created_at ASC`,
      [chargeId],
    );
    return res.rows.map((r) => this.mapAllocation(r));
  }

  async insertReconciliation(rec: ReconciliationRecord, client?: PoolClient): Promise<void> {
    await this.exec(client).query(
      `INSERT INTO billing.reconciliations (
         id, tenant_id, payment_id, charge_id, invoice_id, status, method,
         reconciled_by, reason, created_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [
        rec.id,
        rec.tenantId,
        rec.paymentId,
        rec.chargeId ?? null,
        rec.invoiceId ?? null,
        rec.status,
        rec.method,
        rec.reconciledBy ?? null,
        rec.reason ?? null,
        rec.createdAt,
      ],
    );
  }

  async listReconciliationsForPayment(
    paymentId: string,
    client?: PoolClient,
  ): Promise<ReconciliationRecord[]> {
    const res = await this.exec(client).query<ReconciliationRow>(
      `SELECT * FROM billing.reconciliations WHERE payment_id = $1 ORDER BY created_at ASC`,
      [paymentId],
    );
    return res.rows.map((r) => this.mapReconciliation(r));
  }
}
