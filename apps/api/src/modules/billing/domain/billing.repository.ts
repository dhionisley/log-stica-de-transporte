import type { PoolClient } from 'pg';
import type { BillableOperationalFact } from './billing.types';
import type {
  BillingCycle,
  BillingDisputeRecord,
  BillingItemRecord,
  BillingItemStatus,
  FinancialAdjustmentRecord,
  InvoiceItemRecord,
  InvoiceRecord,
  PreInvoiceRecord,
} from './billing-cycle.entity';

export interface IBillingRepository {
  saveCycle(cycle: BillingCycle, client?: PoolClient): Promise<void>;
  findCycleById(id: string, client?: PoolClient): Promise<BillingCycle | null>;
  findCycleByContractAndPeriod(
    contractId: string,
    periodStart: Date,
    periodEnd: Date,
    client?: PoolClient,
  ): Promise<BillingCycle | null>;

  /**
   * Lê fatos operacionais consolidados (Trip COMPLETED + passageiros + distância + categoria do veículo)
   * sem jamais modificar nenhuma tabela operacional (Seção 2 de billing.md).
   */
  loadBillableTripFacts(
    clientCompanyId: string,
    periodStart: Date,
    periodEnd: Date,
    client?: PoolClient,
  ): Promise<BillableOperationalFact[]>;

  savePreInvoice(preInvoice: PreInvoiceRecord, client?: PoolClient): Promise<void>;
  findPreInvoiceById(id: string, client?: PoolClient): Promise<PreInvoiceRecord | null>;
  findPreInvoiceByCycleId(cycleId: string, client?: PoolClient): Promise<PreInvoiceRecord | null>;

  upsertBillingItemIdempotent(
    item: BillingItemRecord,
    client?: PoolClient,
  ): Promise<{ inserted: boolean; item: BillingItemRecord }>;
  findBillingItemById(id: string, client?: PoolClient): Promise<BillingItemRecord | null>;
  listBillingItems(preInvoiceId: string, client?: PoolClient): Promise<BillingItemRecord[]>;
  updateBillingItemStatus(
    itemId: string,
    status: BillingItemStatus,
    now: Date,
    client?: PoolClient,
  ): Promise<void>;

  saveDispute(dispute: BillingDisputeRecord, client?: PoolClient): Promise<void>;
  findDisputeById(id: string, client?: PoolClient): Promise<BillingDisputeRecord | null>;
  listDisputesForItem(itemId: string, client?: PoolClient): Promise<BillingDisputeRecord[]>;

  appendAdjustment(adjustment: FinancialAdjustmentRecord, client?: PoolClient): Promise<void>;
  listAdjustmentsForPreInvoice(
    preInvoiceId: string,
    client?: PoolClient,
  ): Promise<FinancialAdjustmentRecord[]>;

  saveInvoice(invoice: InvoiceRecord, client?: PoolClient): Promise<void>;
  findInvoiceById(id: string, client?: PoolClient): Promise<InvoiceRecord | null>;
  listInvoicesForPreInvoice(preInvoiceId: string, client?: PoolClient): Promise<InvoiceRecord[]>;
  insertInvoiceItem(item: InvoiceItemRecord, client?: PoolClient): Promise<void>;
  listInvoiceItems(invoiceId: string, client?: PoolClient): Promise<InvoiceItemRecord[]>;
}

export const BILLING_REPOSITORY_TOKEN = Symbol('IBillingRepository');
