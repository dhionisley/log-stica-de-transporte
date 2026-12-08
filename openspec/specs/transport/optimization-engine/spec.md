# transport/optimization-engine Specification

## Purpose
TBD - created by archiving change optimization-engine-solver-and-replanning. Update Purpose after archive.

## Requirements

### Requirement: Multi-Mode Hard-Constrained Optimization Solver with Explicit Infeasibility
The platform SHALL execute optimization runs in `BATCH`, `INCREMENTAL`, `REPLANNING`, and `CONTINGENCY` modes enforcing all hard constraints (segment-level seat capacity, driver/vehicle eligibility, operational availability, and schedule conflicts) and explicitly returning `INFEASIBLE` or `INFEASIBLE_WITHOUT_OVERRIDE` with constraint explanations when no valid plan exists.

#### Scenario: Reusing seat capacity released at intermediate stops
- **WHEN** a trip carries passengers across multiple segments where total distinct passengers exceed vehicle capacity, but peak occupancy on every segment [stop_i -> stop_{i+1}] is less than or equal to vehicle capacity
- **THEN** the optimization solver evaluates capacity per segment, accepts the vehicle as feasible, and produces a ranked recommendation with before/after/delta impact and human-readable explanation

#### Scenario: Reporting explicit infeasibility or override requirement without returning an invalid plan
- **WHEN** no eligible available driver/vehicle pair satisfies required segment capacity and schedule constraints
- **THEN** the optimization solver returns zero recommendations and status `INFEASIBLE` (or `INFEASIBLE_WITHOUT_OVERRIDE` when only schedule overlap blocks an otherwise eligible pair) with explicit constraint reasons

### Requirement: Plan Stability Penalty and Deterministic Run Reproducibility
The platform SHALL penalize operational plan disruption during `REPLANNING` proportionally to trip status (`PLANNED` < `CONFIRMED` < `DISPATCHED` < `IN_PROGRESS`) and reproduce identical optimization results when re-executed from the same persisted `PlanningSnapshot`, `policyVersion`, and `seed`.

#### Scenario: Stability penalty prevents unnecessary resource swap on confirmed or in-progress trips
- **WHEN** a `REPLANNING` run evaluates a `CONFIRMED` or `IN_PROGRESS` trip whose current vehicle and driver remain eligible and feasible alongside a slightly tighter alternative vehicle
- **THEN** the stability disruption penalty causes the solver to rank keeping the current assignment ahead of swapping resources

#### Scenario: Reproducing an optimization run yields an identical deterministic result
- **WHEN** an operator triggers `reproduce` for an existing `OptimizationRun`
- **THEN** the engine reloads the immutable `PlanningSnapshot`, policy version, and seed and produces the exact same run status, recommendations, and deterministic result hash without mutating any trip
