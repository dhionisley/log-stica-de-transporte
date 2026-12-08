# billing/cycles-disputes-invoicing Specification

## Purpose
TBD - created by archiving change billing-cycles-preinvoices-disputes-and-invoicing. Update Purpose after archive.

## Requirements

### Requirement: Idempotent Pre-Invoice Calculation from Consolidated Operational Facts
The platform SHALL calculate tenant-scoped billing cycles (`billing.billing_cycles`) and pre-invoices (`billing.pre_invoices`, `billing.billing_items`) idempotently from completed operational trips using the effective contract version for each trip timestamp without mutating operational records or duplicating items on retry.

#### Scenario: Retrying pre-invoice calculation does not duplicate billing items or mutate trips
- **WHEN** `calculatePreInvoice` is executed twice for the same billing cycle covering completed trips
- **THEN** the second run returns the exact same set of `BillingItems` with preserved `calculation_snapshot` and totals without creating duplicate items or modifying any `transport.trips` record

### Requirement: Auditable Disputes, Append-Only Financial Adjustments, and Partial Invoicing
The platform SHALL support client-scoped billing item disputes (`billing.billing_disputes`), append-only financial adjustments (`billing.financial_adjustments`) that never silently overwrite original item amounts, and partial invoicing (`billing.invoices`, `billing.invoice_items`) that bills only undisputed items while keeping disputed items attached to the original cycle.

#### Scenario: Disputing one item and issuing a partial invoice for undisputed items
- **WHEN** a pre-invoice has Item A and Item B, the client opens a dispute on Item B, and an admin generates an invoice from the pre-invoice
- **THEN** the invoice contains only Item A (marking Item A `INVOICED`), Item B remains `DISPUTED` in the original cycle (`PARTIAL`), resolving the dispute with an accepted credit creates an append-only `billing.financial_adjustments` record without overwriting Item B's original amount, and retrying invoice generation never bills Item A twice
