import type { PoolClient } from 'pg';
import type {
  ChargeRecord,
  FiscalDocumentRecord,
  PaymentAllocationRecord,
  PaymentRecord,
  ReconciliationRecord,
  WebhookReceiptRecord,
} from './fiscal-payments.types';

export interface IFiscalPaymentsRepository {
  saveFiscalDocument(doc: FiscalDocumentRecord, client?: PoolClient): Promise<void>;
  findFiscalDocumentByIdempotencyKey(
    idempotencyKey: string,
    client?: PoolClient,
  ): Promise<FiscalDocumentRecord | null>;
  findActiveFiscalDocumentForInvoice(
    invoiceId: string,
    client?: PoolClient,
  ): Promise<FiscalDocumentRecord | null>;
  updateInvoiceFiscalLink(
    invoiceId: string,
    provider: string,
    externalId: string,
    now: Date,
    client?: PoolClient,
  ): Promise<void>;

  saveCharge(charge: ChargeRecord, client?: PoolClient): Promise<void>;
  findChargeById(id: string, client?: PoolClient): Promise<ChargeRecord | null>;
  findChargeByProviderId(
    provider: string,
    providerChargeId: string,
    client?: PoolClient,
  ): Promise<ChargeRecord | null>;
  listChargesForInvoice(invoiceId: string, client?: PoolClient): Promise<ChargeRecord[]>;

  tryInsertWebhookReceipt(
    receipt: WebhookReceiptRecord,
    client?: PoolClient,
  ): Promise<{ inserted: boolean }>;

  upsertPaymentIdempotent(
    payment: PaymentRecord,
    client?: PoolClient,
  ): Promise<{ inserted: boolean; payment: PaymentRecord }>;
  findPaymentById(id: string, client?: PoolClient): Promise<PaymentRecord | null>;
  updatePaymentStatus(
    paymentId: string,
    status: PaymentRecord['status'],
    now: Date,
    client?: PoolClient,
  ): Promise<void>;

  insertAllocation(allocation: PaymentAllocationRecord, client?: PoolClient): Promise<void>;
  listAllocationsForPayment(
    paymentId: string,
    client?: PoolClient,
  ): Promise<PaymentAllocationRecord[]>;
  listAllocationsForInvoice(
    invoiceId: string,
    client?: PoolClient,
  ): Promise<PaymentAllocationRecord[]>;
  listAllocationsForCharge(
    chargeId: string,
    client?: PoolClient,
  ): Promise<PaymentAllocationRecord[]>;

  insertReconciliation(rec: ReconciliationRecord, client?: PoolClient): Promise<void>;
  listReconciliationsForPayment(
    paymentId: string,
    client?: PoolClient,
  ): Promise<ReconciliationRecord[]>;
}

export const FISCAL_PAYMENTS_REPOSITORY_TOKEN = Symbol('IFiscalPaymentsRepository');
