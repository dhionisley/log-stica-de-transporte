# safety/breakdown-contingency Specification

## Purpose
TBD - created by archiving change breakdown-contingency-and-replanning. Update Purpose after archive.

## Requirements

### Requirement: Human-in-the-Loop Breakdown Contingency Recommendations
The platform SHALL generate deterministic breakdown contingency recommendations (`REPLACE_VEHICLE`, `SPLIT_TRIP`, or `MANUAL_INTERVENTION`) from eligible available fleet vehicles without mutating active trips until an authorized human operator explicitly approves and executes the contingency plan.

#### Scenario: Recommending single vehicle replacement and executing only after human approval
- **WHEN** a breakdown contingency is opened for a trip whose vehicle broke down and an eligible available replacement vehicle has sufficient capacity
- **THEN** the plan transitions to `RECOMMENDED` with strategy `REPLACE_VEHICLE`, blocks execution prior to human approval (`CONTINGENCY_NOT_APPROVED`), and upon `approve` + `execute` blocks the broken vehicle (`OUT_OF_SERVICE`) and appends a new `ACTIVE` `vehicle_assignments` row while marking the previous assignment `REPLACED`

#### Scenario: Recommending passenger split across multiple smaller vehicles when no single vehicle fits
- **WHEN** no single available vehicle has enough seats for all active passengers but two or more available vehicles cover the total demand
- **THEN** the planner recommends strategy `SPLIT_TRIP` detailing the passenger seat split across the selected available vehicles
