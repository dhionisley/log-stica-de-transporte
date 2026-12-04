# fleet/refueling-maintenance-compliance Specification

## Purpose
TBD - created by archiving change fleet-refueling-maintenance-and-compliance. Update Purpose after archive.

## Requirements

### Requirement: Refueling Ledger with Decimal Precision and Odometer Anomaly Guard
The platform SHALL record vehicle refuelings with decimal precision (`liters`, `totalAmount`, `currencyCode`), flag odometer regressions without overwriting the vehicle's official `odometer_km`, and support administrative review.

#### Scenario: Recording refueling updates odometer and detects regression anomalies
- **WHEN** a refueling is recorded with odometer higher than current `odometer_km`
- **THEN** the refueling is persisted and `odometer_km` advances; if a subsequent refueling reports a lower odometer, `odometerAnomaly` is flagged as `true` without decreasing `odometer_km`

### Requirement: Maintenance Plans, Events and Fleet Cost Projection
The platform SHALL manage preventive/corrective maintenance plans and events, automatically tracking maintenance status and computing accurate decimal cost projections combining refuelings and completed maintenance events.

#### Scenario: Creating maintenance plan, completing event and projecting costs
- **WHEN** refuelings and a completed maintenance event exist for a vehicle
- **THEN** `GET /vehicles/:id/cost-projection` returns exact decimal totals for fuel cost, maintenance cost, combined total cost, total liters, and currency

### Requirement: Configurable Compliance Document Expiry Engine and Auto-Block
The platform SHALL evaluate vehicle and driver compliance documents against configurable `days_before` policies (`VALID` -> `EXPIRING` -> `EXPIRED`), automatically marking expired vehicle documents as `EXPIRED`, blocking affected vehicles (`OUT_OF_SERVICE`) when `autoBlockOnExpiry` is enabled, and flagging impacted future trips.

#### Scenario: Expired mandatory vehicle document triggers auto-block and flags future trips
- **WHEN** `evaluateDocumentExpiry` runs and finds a vehicle document past `expires_at` under an active auto-block policy
- **THEN** the document status becomes `EXPIRED`, the vehicle becomes `OUT_OF_SERVICE`, a `VehicleDocumentExpiredBlocked` outbox event is emitted, and impacted future trip IDs are returned
