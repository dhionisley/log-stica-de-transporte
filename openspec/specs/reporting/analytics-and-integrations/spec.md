# reporting/analytics-and-integrations Specification

## Purpose
TBD - created by archiving change analytics-exports-and-integrations. Update Purpose after archive.

## Requirements

### Requirement: Materialized Operational & Financial KPI Projections and Scoped Exports
The platform SHALL maintain tenant-scoped materialized KPI projections (`reporting.daily_operational_kpis`, `reporting.financial_kpi_snapshots`) and execute scoped CSV/JSON/portability export jobs (`reporting.export_jobs`) enforcing multi-company access boundaries and tenant RLS isolation.

#### Scenario: Refreshing projections and exporting scoped CSV plus tenant portability bundle
- **WHEN** KPI projections are refreshed for a tenant with completed trips and paid invoices, a client company requests a scoped CSV export, and a tenant admin requests a portability export
- **THEN** the projections reflect exact operational counts and BigInt financial totals, cross-company export attempts are rejected (`EXPORT_SCOPE_DENIED`), and the tenant portability bundle includes checksummed tenant data strictly isolated from other tenants

### Requirement: Public API v1 Key Authentication and Signed Outbound Webhooks with Retry
The platform SHALL authenticate Public API v1 requests using SHA-256 hashed scoped API keys (`integration.api_keys`) and dispatch outbound tenant webhooks (`integration.webhook_subscriptions`, `integration.webhook_deliveries`) with HMAC-SHA256 signatures, `(subscription_id, event_id)` idempotency, and exponential retry scheduling up to dead-letter status.

#### Scenario: Delivering signed webhooks with exponential retry on failure and deduplicating retries of the same event
- **WHEN** an event matches an active webhook subscription and the first delivery attempt fails with HTTP 503 before succeeding on the second attempt
- **THEN** the first attempt records `RETRY_SCHEDULED` with future `next_attempt_at`, the retry signs the payload with HMAC-SHA256 and marks `DELIVERED`, and re-dispatching the same `(subscription_id, event_id)` is ignored idempotently
