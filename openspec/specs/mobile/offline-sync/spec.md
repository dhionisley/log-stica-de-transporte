# mobile/offline-sync Specification

## Purpose
TBD - created by archiving change mobile-offline-sync-protocol. Update Purpose after archive.

## Requirements

### Requirement: Minimized Operation Package for Driver and Passenger
The platform SHALL provide minimized self-contained operation packages for offline readiness: a Driver package SHALL contain only the trip, stops, required passengers, boarding/dropoff states, policy snapshots, and sync cursor for the driver's assigned trip; a Passenger package SHALL contain only the passenger's own trip segment and boarding/dropoff state without exposing fleet lists or unrelated passengers.

#### Scenario: Driver requests active operation package
- **WHEN** a Driver requests `GET /driver/me/active-operation` for their active assigned trip
- **THEN** the response includes the assigned trip, ordered stops, only passengers belonging to that trip, current boarding/dropoff states, policy snapshots (`toleranceSeconds: 300`, `cutoffSnapshotSeconds: 1800`), `syncCursor`, and `generatedAt`

#### Scenario: Passenger requests current operation package
- **WHEN** a Passenger requests `GET /passenger/me/current-operation`
- **THEN** the response contains only that passenger's assigned trip context, pickup/dropoff stops, boarding/dropoff state, and policy snapshots, never exposing other passengers or fleet inventory

### Requirement: Idempotent Batch Sync with Semantic Conflict Resolution
The platform SHALL process mobile offline command batches via `POST /mobile/sync` enforcing uniqueness on `(tenant_id, client_event_id)`, preserving both `device_recorded_at` and `server_received_at`, returning per-command statuses (`APPLIED`, `ALREADY_APPLIED`, `ACCEPTED_LATE`, `CONFLICT`, `REJECTED`), and never using last-write-wins semantics.

#### Scenario: Duplicate retry of previously applied command
- **WHEN** a mobile client retries a `ConfirmDriverBoarding` command with the same `client_event_id`
- **THEN** the server returns `ALREADY_APPLIED` with the persisted result without re-executing domain transitions or duplicating events

#### Scenario: Dual confirmation arriving offline in reverse order
- **WHEN** a Passenger syncs `ConfirmPassengerBoarding` offline and a Driver later syncs `ConfirmDriverBoarding` offline
- **THEN** both commands are processed semantically and the Boarding transitions to `VALIDATED` regardless of arrival order

#### Scenario: Conflict in one command does not abort the batch
- **WHEN** a batch contains one invalid or conflicting command alongside a valid command
- **THEN** the invalid/conflicting command returns `CONFLICT` or `REJECTED` while the valid command in the same batch is still `APPLIED`

#### Scenario: Invalid or expired cursor triggers full resync indicator
- **WHEN** a client submits an unrecognized or expired `lastServerCursor`
- **THEN** the server responds with `fullResyncRequired: true` while still processing and returning results for the submitted pending commands without discarding them
