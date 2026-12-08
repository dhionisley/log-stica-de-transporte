# transport/optimization-policies-and-matrix Specification

## Purpose
TBD - created by archiving change optimization-policies-and-routing-matrix. Update Purpose after archive.

## Requirements

### Requirement: Versioned Optimization Policies with Monotonic Stability Penalties
The platform SHALL store tenant-scoped versioned optimization policies (`transport.optimization_policies`) defining objective weights, lexicographic priorities, time budgets, and monotonic stability penalties (`PLANNED <= CONFIRMED <= DISPATCHED <= IN_PROGRESS`), ensuring at most one active version per policy name per tenant.

#### Scenario: Creating and activating a new optimization policy version supersedes the previous active version
- **WHEN** a tenant creates policy version 1 (active) and then creates and activates policy version 2 for the same policy name
- **THEN** version 1 is preserved immutably as inactive (`is_active = false`), version 2 becomes the sole active policy (`is_active = true`), and both Outbox and audit records are persisted atomically

#### Scenario: Rejecting non-monotonic stability penalties or negative objective weights
- **WHEN** a caller attempts to create an optimization policy whose `IN_PROGRESS` stability penalty is lower than `PLANNED` or whose objective weight is negative
- **THEN** the domain rejects the policy creation with a validation error without persisting invalid state

### Requirement: Provider-Independent Travel-Time Matrix Caching and Freshness
The platform SHALL compute and cache origin-by-destination travel-time matrices (`transport.travel_time_matrices`) exclusively through `IRoutingProviderPort` using deterministic input hashing and explicit TTL expiration so optimization runs can report matrix freshness in `data_quality`.

#### Scenario: Reusing a fresh cached travel-time matrix and flagging an expired matrix
- **WHEN** a travel-time matrix is requested for the same set of coordinates within its TTL window
- **THEN** the platform returns the cached matrix with `isFresh = true`, and after `expiresAt` passes the matrix is classified as stale (`isFresh = false`) so callers recompute or record degraded data quality
