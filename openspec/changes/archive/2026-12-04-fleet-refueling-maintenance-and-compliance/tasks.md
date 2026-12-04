# Tasks

## 1. Schema e Migrations

- [x] 1.1 Criar migration `infrastructure/migrations/0020_fleet_refueling_maintenance_compliance.sql` com `fleet.refuelings`, `fleet.maintenance_plans`, `fleet.maintenance_events`, `fleet.document_alert_policies`, RLS e seed RBAC.
- [x] 1.2 Atualizar `apps/api/test/migration-runner.integration-spec.ts` para validar as 4 novas tabelas em `fleet`.

## 2. Domínio de Custos, Odômetro e Compliance Documental

- [x] 2.1 Implementar `fleet-cost-and-compliance.policy.ts` em `apps/api/src/modules/fleet-operations/domain` e testes unitários em `apps/api/test/fleet-lifecycle.spec.ts`.

## 3. Infraestrutura, Aplicação e API REST

- [x] 3.1 Implementar `PostgresFleetLifecycleRepository`, `FleetLifecycleService` e `FleetLifecycleController` em `FleetOperationsModule`.

## 4. Testes de Integração e Verificação

- [x] 4.1 Implementar `apps/api/test/fleet-lifecycle.integration-spec.ts` (abastecimento + anomalia odômetro, plano/evento manutenção, projeção decimal de custos, avaliação de vencimento documental com auto-block e impacto em viagens futuras, RLS) e validar lint/build/test.
