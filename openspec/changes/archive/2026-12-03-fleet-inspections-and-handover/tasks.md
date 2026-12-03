# Tasks

## 1. Schema e Migrations

- [x] 1.1 Criar migration `infrastructure/migrations/0019_fleet_inspections_and_handover.sql` com `fleet.vehicle_inspections`, `fleet.inspection_items`, `fleet.inspection_evidence`, `fleet.vehicle_handovers`, `fleet.handover_records`, `fleet.handover_divergences`, RLS obrigatório, FKs compostas e seed RBAC.
- [x] 1.2 Atualizar `apps/api/test/migration-runner.integration-spec.ts` para validar as 6 novas tabelas em `fleet`.

## 2. Domínio de Inspeções e Handover

- [x] 2.1 Implementar `VehicleInspection`, `VehicleHandover` e comparador de divergências em `apps/api/src/modules/fleet-operations/domain` e testes unitários em `apps/api/test/fleet-operations.spec.ts`.

## 3. Infraestrutura, Aplicação e API REST

- [x] 3.1 Implementar `PostgresFleetOperationsRepository`, `FleetOperationsService`, `FleetOperationsController` e `FleetOperationsModule`, registrando em `apps/api/src/app.module.ts`.

## 4. Testes de Integração e Verificação

- [x] 4.1 Implementar `apps/api/test/fleet-operations.integration-spec.ts` (inspeção semanal com bloqueio crítico + impacto em viagem futura, handover com divergência preservando ambos registros sem bloquear veículo, RLS real) e validar lint/build/test.
