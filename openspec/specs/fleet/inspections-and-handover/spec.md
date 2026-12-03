# fleet/inspections-and-handover Specification

## Purpose
TBD - created by archiving change fleet-inspections-and-handover. Update Purpose after archive.

## Requirements

### Requirement: Weekly Vehicle Inspection and Critical Failure Auto-Block
The platform SHALL enforce at most one weekly inspection per `(tenant_id, vehicle_id, inspection_week)`, classify submitted checklists into `VALID`, `VALID_WITH_FINDINGS`, or `FAILED_CRITICAL`, automatically set the vehicle `operational_status` to `OUT_OF_SERVICE` upon `FAILED_CRITICAL`, emit `VehicleBlocked`, and flag any future active trips assigned to the blocked vehicle for replanning.

#### Scenario: Critical inspection failure blocks vehicle and flags future assigned trips
- **WHEN** a driver submits a weekly inspection containing a `CRITICAL_FAILURE` item for a vehicle assigned to a future `CONFIRMED` trip
- **THEN** the inspection status is persisted as `FAILED_CRITICAL`, the vehicle `operational_status` becomes `OUT_OF_SERVICE`, a `VehicleBlocked` outbox event is emitted, and the response reports the impacted future trip IDs for replanning

#### Scenario: Non-critical inspection finding keeps vehicle available
- **WHEN** a weekly inspection contains only `OK` and `NON_CRITICAL` `ISSUE` items
- **THEN** the inspection status is `VALID_WITH_FINDINGS` and the vehicle remains `AVAILABLE`

### Requirement: Non-Destructive Vehicle Handover and Automatic Divergence Detection
The platform SHALL execute vehicle handover transitions `OPEN` -> `OUTGOING_RECORDED` -> `BOTH_RECORDED` -> `COMPLETED` or `COMPLETED_WITH_DIVERGENCE`, preserving both outgoing and incoming records immutably, detecting odometer/fuel/damage divergences automatically without deleting records, and without automatically blocking vehicle operation.

#### Scenario: Handover with odometer or new damage divergence completes with divergence without blocking vehicle
- **WHEN** outgoing and incoming drivers submit handover records with differing fuel level or newly reported damage
- **THEN** both records are preserved in `fleet.handover_records`, divergence rows are created in `fleet.handover_divergences`, handover status becomes `COMPLETED_WITH_DIVERGENCE`, and the vehicle `operational_status` remains unchanged
