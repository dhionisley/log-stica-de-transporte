# tracking/position-ingestion Specification

## Purpose
TBD - created by archiving change tracking-sessions-and-position-ingestion. Update Purpose after archive.

## Requirements

### Requirement: Authorized Operational Tracking Sessions (LGPD Guard)
The platform SHALL only allow opening tracking sessions and ingesting GPS positions when linked to an active authorized operational context (`Trip` in `CONFIRMED`/`IN_PROGRESS` or active `WorkService`), rejecting position ingestion outside an active session with `TRACKING_CONTEXT_NOT_ACTIVE`.

#### Scenario: Opening a tracking session for a confirmed or active trip
- **WHEN** a tracking session is opened for a `Trip` in status `CONFIRMED` or `IN_PROGRESS`
- **THEN** an `ACTIVE` session is persisted in `tracking.operational_tracking_sessions` with `authorization_reason` and `started_at`

#### Scenario: Rejecting position ingestion for closed or inactive session
- **WHEN** a device attempts to ingest positions for a `CLOSED` or non-existent tracking session
- **THEN** the system rejects the request with domain error code `TRACKING_CONTEXT_NOT_ACTIVE` and persists no position points

### Requirement: Dedicated Batch Position Ingestion Without Event Bus Congestion
The platform SHALL ingest GPS position batches idempotently by `(tenant_id, position_id)` directly into `tracking.position_events` and update `tracking.current_positions` via upsert without emitting raw GPS events into `integration.outbox_events`.

#### Scenario: Batch ingestion updates current position and deduplicates retries
- **WHEN** a batch of positions is ingested for an active session and later retried with the same `position_id`
- **THEN** each unique position is stored once in `tracking.position_events`, `tracking.current_positions` reflects the latest `recorded_at_device`, and zero raw GPS rows are added to `integration.outbox_events`

### Requirement: Strict Passenger Vehicle Visibility Gate
The platform SHALL restrict passenger position queries so a passenger can ONLY view the current position of the vehicle actively assigned to their own ongoing trip, denying access to any other vehicle.

#### Scenario: Passenger views own assigned vehicle
- **WHEN** a passenger queries current vehicle position for their active trip
- **THEN** the system returns the latest position of the vehicle assigned to that trip

#### Scenario: Passenger attempts to view unrelated vehicle
- **WHEN** a passenger queries a vehicle not assigned to their active trip
- **THEN** the system rejects the request with `PASSENGER_VEHICLE_VISIBILITY_DENIED`
