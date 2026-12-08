# billing/contracts-and-dsl Specification

## Purpose
TBD - created by archiving change contracts-and-billing-dsl. Update Purpose after archive.

## Requirements

### Requirement: Immutable Versioned Commercial Contracts with Effective Dating
The platform SHALL manage tenant-scoped commercial contracts (`crm.contracts`) and effective-dated contract versions (`crm.contract_versions`) whose pricing rules freeze immutably upon activation so activating a newer contract version never alters historical billing resolution.

#### Scenario: Activating a new contract version preserves historical effective-date resolution
- **WHEN** a contract activates version 1 effective from `2026-01-01` and later activates version 2 effective from `2026-06-01`
- **THEN** resolving the effective contract version for `2026-03-15` returns version 1 with its frozen pricing snapshot, while resolving for `2026-07-01` returns version 2, and attempting to mutate version 1 is rejected (`CONTRACT_VERSION_IMMUTABLE`)

### Requirement: Controlled Declarative Billing DSL with Exact Decimal Math and Ambiguity Detection
The platform SHALL validate and evaluate billing rules (`PER_PASSENGER`, `PER_TRIP`, `PER_KM`, `PER_VEHICLE_DAY`, `PER_TIME`, `FIXED`, `COMPOSITE`) using a strict declarative DSL without arbitrary tenant code execution, rejecting ambiguous overlapping rules prior to activation and performing all monetary calculations with exact `BigInt` decimal arithmetic and explicit rounding provenance.

#### Scenario: Evaluating a composite rule with exact decimal math and full provenance
- **WHEN** a contract version defines a `COMPOSITE` rule combining base per-trip fee, per-passenger fee, and excess km fee above an included km threshold
- **THEN** the evaluator produces exact decimal amounts without floating-point drift along with a structured `calculation_snapshot` detailing contract version, rule components, quantities, unit prices, unrounded intermediate, and rounding mode

#### Scenario: Blocking activation of ambiguous competing billing rules
- **WHEN** a draft contract version contains two active rules of the same type and same priority with overlapping vehicle category conditions
- **THEN** contract version activation is rejected with `AMBIGUOUS_BILLING_RULES` before persisting active state
