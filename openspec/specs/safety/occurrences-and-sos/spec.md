# safety/occurrences-and-sos Specification

## Purpose
TBD - created by archiving change safety-occurrences-and-sos. Update Purpose after archive.

## Requirements

### Requirement: Occurrence Lifecycle Independent of Trip Closure
The platform SHALL manage operational occurrences through `OPEN` -> `IN_ANALYSIS` -> `RESOLVED` -> `CLOSED`, recording append-only timeline actions and preserving open occurrences even after the associated trip finishes.

#### Scenario: Full occurrence lifecycle with append-only timeline
- **WHEN** an occurrence is opened, acknowledged, resolved, and closed
- **THEN** it transitions deterministically `OPEN` -> `IN_ANALYSIS` -> `RESOLVED` -> `CLOSED` with append-only entries in `safety.occurrence_actions` and audit records

### Requirement: Idempotent Priority Emergency SOS With Onboard Passenger Snapshot and Driver Alert
The platform SHALL process emergency SOS activations idempotently by `(tenant_id, client_event_id)` with `CRITICAL` priority, snapshotting onboard passengers at activation time, notifying the assigned driver immediately when triggered by a passenger inside an active vehicle, and requiring a formal resolution before closure without ever deleting evidence.

#### Scenario: Passenger triggers SOS in active trip and retries idempotently
- **WHEN** a passenger triggers `POST /emergencies/sos` with a `clientEventId` during an active trip
- **THEN** an `ACTIVE` emergency is persisted with onboard passenger snapshots, `driverNotified` is `true` for the assigned driver, and retrying with the same `clientEventId` returns the existing emergency without duplicating it

#### Scenario: Emergency cannot be closed without formal resolution
- **WHEN** an operator attempts to close an `ACTIVE` or `HANDLING` emergency before recording resolution
- **THEN** the platform rejects closure with `EMERGENCY_RESOLUTION_REQUIRED`
