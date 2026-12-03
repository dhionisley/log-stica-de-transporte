# Tasks

## 1. Schema e Migrations

- [x] 1.1 Criar migration `infrastructure/migrations/0016_tracking_sessions_and_positions.sql` criando schema `tracking` com `operational_tracking_sessions`, `position_events`, `current_positions`, RLS obrigatório, PostGIS `geography(Point,4326)` e seed RBAC.
- [x] 1.2 Atualizar `apps/api/test/migration-runner.integration-spec.ts` para validar as tabelas no schema `tracking`.

## 2. Domínio de Tracking

- [x] 2.1 Implementar entidades puras `TrackingSession` e validação de coordenadas/posições em `apps/api/src/modules/tracking/domain` e testes unitários em `apps/api/test/tracking.spec.ts`.

## 3. Infraestrutura, Aplicação e API REST

- [x] 3.1 Implementar `PostgresTrackingRepository`, `TrackingManagementService`, `TrackingController` e `TrackingModule` em `apps/api/src/modules/tracking` e registrar em `apps/api/src/app.module.ts`.

## 4. Testes de Integração e Verificação

- [x] 4.1 Implementar `apps/api/test/tracking.integration-spec.ts` (ciclo de sessão, ingestão em lote sem spam no Outbox, deduplicação, trajetória e gate de visibilidade do passageiro) e validar lint/build/test.
