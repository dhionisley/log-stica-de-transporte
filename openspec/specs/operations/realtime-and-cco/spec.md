# operations/realtime-and-cco Specification

## Purpose
TBD - created by archiving change realtime-gateway-and-operations-center. Update Purpose after archive.

## Requirements

### Requirement: Server-Side Realtime Subscription Authorization
The platform SHALL authorize every realtime channel subscription on the server (`operations.overview`, `trip.{id}`, `vehicle.{id}`, `user.self`, `emergency.{id}`) based on tenant scope, role, and active operational link, preventing passengers from subscribing to fleet overview or arbitrary vehicles by UUID.

#### Scenario: Operator authorized for operations overview
- **WHEN** a tenant operator with `ops:realtime:subscribe` requests subscription to `operations.overview`
- **THEN** the authorizer grants subscription and returns the scoped channel token/descriptor

#### Scenario: Passenger denied arbitrary vehicle subscription
- **WHEN** a passenger attempts to subscribe to `vehicle.{unrelatedVehicleId}` or `operations.overview`
- **THEN** the authorizer denies the subscription with `REALTIME_SUBSCRIPTION_DENIED`

#### Scenario: Passenger authorized only for own active trip vehicle
- **WHEN** a passenger subscribes to `vehicle.{assignedVehicleId}` while actively linked to an ongoing trip using that vehicle
- **THEN** the authorizer grants subscription strictly for that vehicle

### Requirement: Semantic Operational Alerts and CCO Read Models
The platform SHALL provide specialized Operations Center read models (`overview`, `trips`, `vehicles`, `alerts`, `trip context`) and manage semantic operational alerts through `OPEN` -> `ACKNOWLEDGED` -> `RESOLVED` lifecycle with audit trail and outbox publication.

#### Scenario: Creating, acknowledging and resolving a semantic operational alert
- **WHEN** an operator or detector creates an `OPEN` operational alert (e.g. `ROUTE_DELAY` or `SIGNAL_LOST`), acknowledges it, and resolves it
- **THEN** the alert transitions deterministically `OPEN` -> `ACKNOWLEDGED` -> `RESOLVED`, increments version, and appends outbox and audit records

### Requirement: Tenant-Scoped Position Retention and Purge Hook
The platform SHALL allow configuring per-tenant GPS position retention windows and purging historical `tracking.position_events` older than the tenant's retention policy without affecting other tenants.

#### Scenario: Purging expired tracking positions for a single tenant
- **WHEN** `purgeExpiredPositions` runs for Tenant A with a 30-day retention policy
- **THEN** only Tenant A's `tracking.position_events` older than 30 days are deleted while newer positions and other tenants' data remain intact
