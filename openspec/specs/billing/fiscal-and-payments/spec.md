# billing/fiscal-and-payments Specification

## Purpose
TBD - created by archiving change fiscal-payments-and-reconciliation. Update Purpose after archive.

## Requirements

### Requirement: Idempotent Fiscal Document Issuance Safe Against Provider Timeouts
The platform SHALL issue fiscal documents (`fiscal.fiscal_documents`) exclusively through `IFiscalProviderPort` using deterministic business idempotency keys and querying provider status after a timeout (`TIMEOUT_UNKNOWN`) before deciding to retry so timeouts never cause duplicate fiscal issuance.

#### Scenario: Reconciling an authorized fiscal document after an initial timeout without issuing a duplicate
- **WHEN** the first fiscal issuance attempt for an invoice times out (persisting `TIMEOUT_UNKNOWN`) while the provider actually authorized the document, and a retry is executed
- **THEN** the service queries `fiscalProvider.getStatus` first, reconciles the existing document to `AUTHORIZED`, updates `billing.invoices.fiscal_external_id`, and never invokes `fiscalProvider.issue` a second time

### Requirement: Signed Idempotent Payment Webhooks, Partial Payments, Overpayment Handling and Audited Manual Reconciliation
The platform SHALL generate PIX and Boleto charges through `IPaymentProviderPort`, authenticate incoming provider webhooks via HMAC-SHA256 signature verification, deduplicate callbacks idempotently, reconcile partial/full/overpayments via `billing.payment_allocations` using exact `BigInt` decimal math, and enforce audited manual reconciliation.

#### Scenario: Processing duplicate webhooks idempotently and settling an invoice via partial payments
- **WHEN** a signed webhook reports a partial PIX payment of `600.00` for a `1000.00` invoice, the same webhook event is replayed, and later a second payment of `400.00` arrives
- **THEN** the first webhook marks the invoice `PARTIALLY_PAID` with `600.00` allocated, the duplicate replay is ignored idempotently (`duplicate = true`), and the second payment settles the invoice to `PAID` with `1000.00` total allocated

#### Scenario: Auditing manual reconciliation without exceeding payment amount
- **WHEN** an authorized operator manually reconciles an unmatched payment against a charge with an explicit reason
- **THEN** the platform persists a `MANUAL` reconciliation record, creates the corresponding `payment_allocations` entry, writes immutable audit and Outbox records, and rejects any allocation that would exceed `payment.amount`
