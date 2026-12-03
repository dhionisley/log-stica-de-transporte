# Tasks

## 1. Schema e Migrations

- [x] 1.1 Criar migration `infrastructure/migrations/0018_service_geofence_events_and_execution.sql` atualizando `service.work_services` e criando `service.service_attendance`, `service.geofence_events` e `service.geofence_escalation_policies` com RLS e PostGIS.
- [x] 1.2 Atualizar `apps/api/test/migration-runner.integration-spec.ts` para validar as novas tabelas em `service`.

## 2. Domínio de Execução de Serviço e Geofence

- [x] 2.1 Expandir `WorkService` e criar regras puras de geofence (`point-in-polygon`, janela horária, subestado `INSIDE_GEOFENCE`/`OUTSIDE_GEOFENCE`, escalonamento sem culpa automática) em `apps/api/src/modules/work-services/domain` e testes unitários em `apps/api/test/work-services.spec.ts`.

## 3. Infraestrutura, Aplicação e API REST

- [x] 3.1 Expandir `PostgresWorkServiceRepository`, `WorkServiceManagementService` e `WorkServiceController` com endpoints de start, complete, geofence events (`EXIT`/`RETURN`) e escalation policy.

## 4. Testes de Integração e Verificação

- [x] 4.1 Expandir `apps/api/test/work-services.integration-spec.ts` (ou criar `service-geofence.integration-spec.ts`) validando PostGIS geofence guards, bloqueio de início precoce/fora da cerca, saída/retorno sem alterar `ACTIVE`, evidência de atraso de transporte e escalonamento configurável; rodar lint/build/test.
