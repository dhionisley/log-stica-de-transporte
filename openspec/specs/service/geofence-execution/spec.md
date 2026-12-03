# service/geofence-execution Specification

## Purpose
TBD - created by archiving change service-geofence-lifecycle-and-escalation. Update Purpose after archive.

## Requirements

### Requirement: Geofence and Time-Window Guards for Service Start and Completion
The platform SHALL enforce employee identity, valid acceptance status (`ACCEPTED` or `READY_TO_START`), geographic containment inside the assigned `ServiceLocation` geofence, and allowed time window before transitioning a `WorkService` to `ACTIVE` or `COMPLETED`, allowing completion outside normal guards only via audited administrative exception.

#### Scenario: Blocking early start or start outside geofence
- **WHEN** an employee attempts to start a `WorkService` before the allowed start window or from coordinates outside the assigned `ServiceLocation` geofence
- **THEN** the system rejects the transition with `EARLY_START_NOT_ALLOWED` or `OUTSIDE_SERVICE_GEOFENCE` and keeps the service unstarted

#### Scenario: Starting and completing a service inside geofence within valid windows
- **WHEN** the assigned employee starts the service inside the geofence during the allowed window and completes it inside the geofence at or after `endsAt`
- **THEN** the `WorkService` transitions to `ACTIVE` (with `geofenceState: INSIDE_GEOFENCE`) and then to `COMPLETED`, persisting attendance and append-only geofence events

### Requirement: Geofence Exit and Return Substate Without Altering Active Status or Auto-Blaming
The platform SHALL track `EXIT` and `RETURN` geofence events during an `ACTIVE` `WorkService` by updating only `geofence_state` (`OUTSIDE_GEOFENCE` / `INSIDE_GEOFENCE`) while keeping the main status `ACTIVE`, evaluating configurable client-company escalation policies without automatic blame attribution, and supporting offline timestamps and transport delay evidence links.

#### Scenario: Employee exits and returns to geofence during active service
- **WHEN** a geofence `EXIT` event is recorded while a `WorkService` is `ACTIVE`
- **THEN** the main status remains `ACTIVE`, `geofence_state` transitions to `OUTSIDE_GEOFENCE`, an append-only event is persisted with configurable escalation evaluation (`blameAssigned: false`), and a subsequent `RETURN` transitions `geofence_state` back to `INSIDE_GEOFENCE`

#### Scenario: Offline geofence event with transport delay evidence
- **WHEN** a late offline service start or geofence event arrives with `deviceRecordedAt` and a `transportDelayEvidenceTripId`
- **THEN** both `device_recorded_at` and `server_received_at` are preserved alongside the linked trip evidence without overwriting device time
