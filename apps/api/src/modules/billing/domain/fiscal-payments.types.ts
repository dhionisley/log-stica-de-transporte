import type { PaymentChargeMethod } from './payment-provider.port';

export type FiscalDocumentStatus =
  | 'PENDING_ISSUANCE'
  | 'ISSUING'
  | 'AUTHORIZED'
  | 'TIMEOUT_UNKNOWN'
  | 'CANCELLED'
  | 'REJECTED';

export type ChargeStatus =
  | 'PENDING'
  | 'ACTIVE'
  | 'PARTIALLY_PAID'
  | 'PAID'
  | 'EXPIRED'
  | 'CANCELLED';

export type PaymentStatus =
  | 'RECEIVED'
  | 'RECONCILED'
  | 'PARTIALLY_ALLOCATED'
  | 'UNMATCHED'
  | 'OVERPAID';

export type ReconciliationStatus =
  | 'MATCHED'
  | 'PARTIAL'
  | 'OVERPAYMENT_REVIEW'
  | 'UNMATCHED';

export type ReconciliationMethod = 'AUTO' | 'MANUAL';

export interface FiscalDocumentRecord {
  id: string;
  tenantId: string;
  invoiceId: string;
  provider: string;
  idempotencyKey: string;
  externalReference: string;
  documentNumber?: string;
  status: FiscalDocumentStatus;
  payloadMetadata: Record<string, unknown>;
  lastError?: string;
  issuedAt?: Date;
  cancelledAt?: Date;
  version: number;
  createdBy?: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface ChargeRecord {
  id: string;
  tenantId: string;
  invoiceId: string;
  provider: string;
  providerChargeId?: string;
  method: PaymentChargeMethod;
  status: ChargeStatus;
  amount: string;
  currencyCode: string;
  paymentReference?: string;
  expiresAt?: Date;
  paidAt?: Date;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface PaymentRecord {
  id: string;
  tenantId: string;
  provider: string;
  providerTransactionId: string;
  amount: string;
  currencyCode: string;
  receivedAt: Date;
  status: PaymentStatus;
  rawReference?: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface PaymentAllocationRecord {
  id: string;
  tenantId: string;
  paymentId: string;
  chargeId: string;
  invoiceId: string;
  allocatedAmount: string;
  createdAt: Date;
}

export interface ReconciliationRecord {
  id: string;
  tenantId: string;
  paymentId: string;
  chargeId?: string;
  invoiceId?: string;
  status: ReconciliationStatus;
  method: ReconciliationMethod;
  reconciledBy?: string;
  reason?: string;
  createdAt: Date;
}

export interface WebhookReceiptRecord {
  id: string;
  tenantId: string;
  provider: string;
  providerEventId: string;
  eventType: string;
  signatureVerified: boolean;
  payloadHash: string;
  processedAt: Date;
}
