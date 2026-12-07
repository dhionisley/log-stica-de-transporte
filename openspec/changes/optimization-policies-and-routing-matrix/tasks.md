# Tasks: Optimization Policies, Travel-Time Matrix & Run Provenance (M10.1)

- [x] 1. Criar migration `infrastructure/migrations/0023_optimization_policies_and_runs.sql` com `transport.optimization_policies`, `transport.travel_time_matrices`, `transport.optimization_runs`, evolução de `transport.optimization_recommendations`, RLS estrito e seed RBAC; atualizar `apps/api/test/migration-runner.integration-spec.ts`.
- [x] 2. Implementar domínio puro em `apps/api/src/modules/planning/domain/`: `optimization-policy.entity.ts`, `travel-time-matrix.entity.ts`, `optimization-run.entity.ts`, `routing-provider.port.ts` e `haversine-routing-provider.adapter.ts`.
- [x] 3. Implementar repositório `PostgresOptimizationRepository`, serviço `OptimizationGovernanceService` (com Outbox + `audit.audit_records`) e controller REST `OptimizationPolicyController`, registrando no `PlanningModule`.
- [x] 4. Implementar testes unitários (`optimization-governance.spec.ts`) e testes de integração PostgreSQL com RLS real (`optimization-governance.integration-spec.ts`).
- [x] 5. Validar localmente (`tsc --noEmit`, `lint:api`, `build:api`, `test:api`, `lint:web`, `build:web` e `openspec validate --strict`).
