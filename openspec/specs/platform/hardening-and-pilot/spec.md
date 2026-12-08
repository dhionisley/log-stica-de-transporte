# platform/hardening-and-pilot Specification

## Purpose
TBD - created by archiving change hardening-and-pilot-readiness. Update Purpose after archive.

## Requirements

### Requirement: Traffic-Class Rate Limiting and Low-Cardinality Pilot SLI Telemetry
The platform SHALL enforce sliding-window rate limiting partitioned by traffic class so analytical/public workloads never throttle `SOS_CRITICAL` traffic, and expose low-cardinality technical, operational, and security SLI metrics via `GET /health/sli` without PII or `tenant_id` labels.

#### Scenario: Reporting saturation never blocks SOS traffic and SLI percentiles are recorded
- **WHEN** `REPORTING_EXPORT` requests exhaust their sliding-window limit while `SOS_CRITICAL` requests arrive concurrently
- **THEN** excess `REPORTING_EXPORT` calls are throttled (`allowed = false`), `SOS_CRITICAL` calls continue to be allowed, and `PilotTelemetryService` records rate-limit counters and latency percentiles without PII

### Requirement: Global Tenant RLS Verification, SOS Burst Resilience, and End-to-End Platform Gate
The platform SHALL continuously verify in CI that every tenant-scoped PostgreSQL table enforces `ENABLE` and `FORCE ROW LEVEL SECURITY` with active isolation policies, that concurrent SOS bursts deduplicate idempotently without losing alerts, and that the complete operational-to-financial-to-reporting E2E flow succeeds cleanly on a freshly migrated database.

#### Scenario: Auditing all tenant-scoped tables and running the full vertical E2E flow with concurrent SOS load
- **WHEN** all migrations (`0001`–`0027`) are applied to a clean PostGIS database and the M14 E2E hardening suite executes
- **THEN** 100% of tenant-scoped tables report `relrowsecurity = true` and `relforcerowsecurity = true`, 20 concurrent SOS events (10 unique + 10 replays) persist exactly 10 emergencies with CCO `CRITICAL` alerts, and the full flow from trip planning through optimization, boarding, billing, NFS-e, PIX reconciliation, KPI projection, and portability export completes with zero cross-tenant leakage
