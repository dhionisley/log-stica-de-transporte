# Tasks

## 1. Schema e Migrations

- [x] 1.1 Criar migration `infrastructure/migrations/0022_safety_breakdown_contingency.sql` com `safety.contingency_plans`, RLS obrigatório, FKs compostas e seed RBAC.
- [x] 1.2 Atualizar `apps/api/test/migration-runner.integration-spec.ts` para validar `safety.contingency_plans`.

## 2. Domínio de Contingência de Pane

- [x] 2.1 Implementar `ContingencyPlan` e `computeBreakdownRecommendation` (`REPLACE_VEHICLE`, `SPLIT_TRIP`, `MANUAL_INTERVENTION`) em `apps/api/src/modules/safety/domain` e testes unitários em `apps/api/test/contingency.spec.ts`.

## 3. Infraestrutura, Aplicação e API REST

- [x] 3.1 Implementar `PostgresContingencyRepository`, `ContingencyService` e `ContingencyController` integrados ao `SafetyModule`.

## 4. Testes de Integração e Verificação

- [x] 4.1 Implementar `apps/api/test/contingency.integration-spec.ts` (recomendação `REPLACE_VEHICLE` e `SPLIT_TRIP`, bloqueio sem aprovação humana, execução preservando histórico append-only de `vehicle_assignments`, RLS) e validar lint/build/test.
