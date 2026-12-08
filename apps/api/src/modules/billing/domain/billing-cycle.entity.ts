import { randomUUID } from 'node:crypto';
import { BillingDomainError } from './billing.types';
import { MoneyDecimal } from './money-decimal.vo';

export type BillingCycleStatus =
  | 'OPEN'
  | 'CALCULATING'
  | 'REVIEW'
  | 'APPROVED'
  | 'PARTIAL'
  | 'CLOSED';

export type PreInvoiceStatus =
  | 'DRAFT'
  | 'REVIEW'
  | 'APPROVED'
  | 'PARTIALLY_INVOICED'
  | 'INVOICED'
  | 'CLOSED';

export type BillingItemStatus =
  | 'CALCULATED'
  | 'APPROVED'
  | 'DISPUTED'
  | 'EXCLUDED'
  | 'INVOICED';

export type BillingDisputeStatus =
  | 'OPEN'
  | 'UNDER_REVIEW'
  | 'ACCEPTED'
  | 'REJECTED'
  | 'RESOLVED';

export type InvoiceStatus =
  | 'DRAFT'
  | 'ISSUING'
  | 'ISSUED'
  | 'PARTIALLY_PAID'
  | 'PAID'
  | 'OVERDUE'
  | 'CANCELLED';

export type FinancialAdjustmentType =
  | 'CREDIT_NOTE'
  | 'DEBIT_NOTE'
  | 'DISPUTE_CREDIT'
  | 'DISPUTE_EXCLUSION'
  | 'MANUAL_DISCOUNT';

export interface BillingCycleProps {
  id: string;
  tenantId: string;
  clientCompanyId: string;
  contractId: string;
  periodStart: Date;
  periodEnd: Date;
  status: BillingCycleStatus;
  generatedAt?: Date;
  version: number;
  createdBy?: string;
  createdAt: Date;
  updatedAt: Date;
}

export class BillingCycle {
  private constructor(private props: BillingCycleProps) {}

  static create(input: {
    id?: string;
    tenantId: string;
    clientCompanyId: string;
    contractId: string;
    periodStart: Date;
    periodEnd: Date;
    createdBy?: string;
    now?: Date;
  }): BillingCycle {
    if (input.periodEnd.getTime() <= input.periodStart.getTime()) {
      throw new BillingDomainError('INVALID_BILLING_PERIOD', 'periodEnd must be after periodStart');
    }
    const now = input.now ?? new Date();
    return new BillingCycle({
      id: input.id ?? randomUUID(),
      tenantId: input.tenantId,
      clientCompanyId: input.clientCompanyId,
      contractId: input.contractId,
      periodStart: input.periodStart,
      periodEnd: input.periodEnd,
      status: 'OPEN',
      version: 1,
      createdBy: input.createdBy,
      createdAt: now,
      updatedAt: now,
    });
  }

  static reconstitute(props: BillingCycleProps): BillingCycle {
    return new BillingCycle({ ...props });
  }

  markReview(now: Date = new Date()): void {
    if (this.props.status === 'CLOSED') {
      throw new BillingDomainError('BILLING_CYCLE_CLOSED', 'Cannot recalculate a closed billing cycle');
    }
    this.props.status = 'REVIEW';
    this.props.generatedAt = this.props.generatedAt ?? now;
    this.props.updatedAt = now;
  }

  markApproved(now: Date = new Date()): void {
    if (this.props.status !== 'REVIEW' && this.props.status !== 'PARTIAL') {
      throw new BillingDomainError(
        'INVALID_STATE_TRANSITION',
        `Cannot approve billing cycle in status ${this.props.status}`,
      );
    }
    this.props.status = 'APPROVED';
    this.props.updatedAt = now;
  }

  markPartial(now: Date = new Date()): void {
    this.props.status = 'PARTIAL';
    this.props.updatedAt = now;
  }

  markClosed(now: Date = new Date()): void {
    this.props.status = 'CLOSED';
    this.props.updatedAt = now;
  }

  get id(): string {
    return this.props.id;
  }
  get tenantId(): string {
    return this.props.tenantId;
  }
  get clientCompanyId(): string {
    return this.props.clientCompanyId;
  }
  get contractId(): string {
    return this.props.contractId;
  }
  get periodStart(): Date {
    return this.props.periodStart;
  }
  get periodEnd(): Date {
    return this.props.periodEnd;
  }
  get status(): BillingCycleStatus {
    return this.props.status;
  }
  get generatedAt(): Date | undefined {
    return this.props.generatedAt;
  }
  get version(): number {
    return this.props.version;
  }
  get createdBy(): string | undefined {
    return this.props.createdBy;
  }
  get createdAt(): Date {
    return this.props.createdAt;
  }
  get updatedAt(): Date {
    return this.props.updatedAt;
  }
}

export interface PreInvoiceRecord {
  id: string;
  tenantId: string;
  billingCycleId: string;
  status: PreInvoiceStatus;
  subtotal: string;
  adjustments: string;
  total: string;
  currencyCode: string;
  calculationCutoffAt: Date;
  generatedAt: Date;
  approvedBy?: string;
  approvedAt?: Date;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface BillingItemRecord {
  id: string;
  tenantId: string;
  preInvoiceId: string;
  sourceType: string;
  sourceId: string;
  contractVersionId: string;
  billingRuleId: string;
  description: string;
  quantity: string;
  unit: string;
  unitPrice: string | null;
  amount: string;
  currencyCode: string;
  calculationSnapshot: Record<string, unknown>;
  status: BillingItemStatus;
  createdAt: Date;
  updatedAt: Date;
}

export interface BillingDisputeRecord {
  id: string;
  tenantId: string;
  billingItemId: string;
  openedBy?: string;
  reason: string;
  status: BillingDisputeStatus;
  openedAt: Date;
  resolvedBy?: string;
  resolvedAt?: Date;
  resolution?: string;
  version: number;
}

export interface FinancialAdjustmentRecord {
  id: string;
  tenantId: string;
  preInvoiceId?: string;
  invoiceId?: string;
  billingItemId?: string;
  adjustmentType: FinancialAdjustmentType;
  amount: string;
  currencyCode: string;
  reason: string;
  authorizedBy?: string;
  createdAt: Date;
}

export interface InvoiceRecord {
  id: string;
  tenantId: string;
  clientCompanyId: string;
  contractId: string;
  preInvoiceId: string;
  invoiceNumber?: string;
  status: InvoiceStatus;
  issuedAt?: Date;
  dueAt?: Date;
  subtotal: string;
  adjustments: string;
  total: string;
  currencyCode: string;
  fiscalProvider?: string;
  fiscalExternalId?: string;
  version: number;
  createdBy?: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface InvoiceItemRecord {
  id: string;
  tenantId: string;
  invoiceId: string;
  billingItemId: string;
  amount: string;
  createdAt: Date;
}

/**
 * Calcula subtotal, ajustes e total em aritmética BigInt exata (nunca float).
 * Itens EXCLUDED não entram no subtotal; ajustes append-only somam algebricamente.
 */
export function computePreInvoiceTotals(
  items: Pick<BillingItemRecord, 'amount' | 'status'>[],
  adjustments: Pick<FinancialAdjustmentRecord, 'amount'>[],
): { subtotal: string; adjustments: string; total: string } {
  let subtotal = MoneyDecimal.ZERO;
  for (const item of items) {
    if (item.status === 'EXCLUDED') continue;
    subtotal = subtotal.add(MoneyDecimal.parse(item.amount));
  }

  let adjSum = MoneyDecimal.ZERO;
  for (const adj of adjustments) {
    adjSum = adjSum.add(MoneyDecimal.parse(adj.amount));
  }

  const total = subtotal.add(adjSum);
  return {
    subtotal: subtotal.toNumericString(),
    adjustments: adjSum.toNumericString(),
    total: total.toNumericString(),
  };
}
