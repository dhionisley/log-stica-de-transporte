# Tasks

## 1. Schema e Migrations de Banco de Dados

- [x] 1.1 Criar migration `infrastructure/migrations/0012_transport_trips_and_capacity.sql` com tabelas `transport.trips`, `transport.trip_stops` (PostGIS `geography(Point, 4326)` + índice GIST), `transport.trip_passengers`, `transport.driver_assignments`, `transport.vehicle_assignments` e `transport.trip_segment_capacity`, RLS obrigatório via `app.tenant_id`, FKs compostas tenant-aware e permissões seed (`trips:read`, `trips:write`, `trips:confirm`, `trips:dispatch`, `trips:admin`), verificando sintaxe SQL e constraints.
- [x] 1.2 Atualizar teste de runner de migrações em `apps/api/test/migration-runner.integration-spec.ts` para incluir a migração 0012 e verificar a estrutura das tabelas criadas.

## 2. Camada de Domínio de Viagens, Paradas, Alocações e Capacidade por Segmento

- [x] 2.1 Modelar agregado `Trip`, entidades `TripStop`, `TripPassenger`, `DriverAssignment`, `VehicleAssignment` e tipos de domínio em `apps/api/src/modules/trips/domain`, cobrindo máquinas de estados de `Trip` e `TripStop` e validação de coerência embarque/desembarque.
- [x] 2.2 Implementar motor de domínio `SegmentCapacityCalculator` em `apps/api/src/modules/trips/domain/segment-capacity.calculator.ts` para cálculo de ocupação planejada e confirmada por trecho consecutivo e validação de `seat_units`, verificando invariantes com testes unitários em `apps/api/test/trips.spec.ts`.

## 3. Camada de Infraestrutura e Persistência Postgres PostGIS

- [x] 3.1 Implementar `PostgresTripRepository` em `apps/api/src/modules/trips/infrastructure/postgres-trip.repository.ts` com isolamento RLS, lock otimista (`version`), persistência espacial de `trip_stops`, histórico append-only de `driver_assignments` e `vehicle_assignments`, projeção `trip_segment_capacity` e consulta de sobreposição temporal de recursos.

## 4. Camada de Aplicação, ConfirmTrip Guards e Transactional Outbox

- [x] 4.1 Implementar `TripManagementService` em `apps/api/src/modules/trips/application/trip-management.service.ts` para planejamento de viagens, atribuição e substituição histórica de motorista/veículo, execução completa dos `ConfirmTrip` guards (integrado ao `EligibilityService`, capacidade por segmento e conflito temporal), despacho, progresso de paradas, conclusão, cancelamento, encerramento excepcional, publicação atômica no Transactional Outbox e auditoria append-only.

## 5. Endpoints REST e Módulo NestJS

- [x] 5.1 Criar DTOs com validação Zod e `TripController` em `apps/api/src/modules/trips/controllers/trip.controller.ts` cobrindo `POST /trips/plan`, `GET /trips`, `GET /trips/:id`, `POST /trips/:id/assign-driver`, `POST /trips/:id/assign-vehicle`, `POST /trips/:id/confirm`, `POST /trips/:id/dispatch`, `POST /trips/:id/complete`, `POST /trips/:id/cancel`, `POST /trips/:id/terminate`, `GET /trips/:id/stops`, `POST /trips/:id/stops/:stopId/arrive`, `POST /trips/:id/stops/:stopId/complete` e `GET /trips/:id/capacity`.
- [x] 5.2 Criar `TripsModule` e registrar em `apps/api/src/app.module.ts`, verificando compilação do backend via `pnpm build:api`.

## 6. Testes de Integração e Verificação Completa

- [x] 6.1 Implementar suíte de testes de integração em `apps/api/test/trips.integration-spec.ts` cobrindo planejamento, capacidade por segmento com renovação de assentos e bloqueio por superlotação, `ConfirmTrip` guards com recursos inelegíveis e conflito temporal de motorista/veículo, histórico de substituição de veículo e ciclo completo até `COMPLETED`.
- [x] 6.2 Executar suíte completa de qualidade e testes (`pnpm test:api`, `pnpm lint:api`, `pnpm build:api`, `pnpm lint:web`, `pnpm build:web`) garantindo conformidade total.

## Workflow follow-up

- Apresentar proposta validada ao usuário para aprovação formal.
- Aplicar tarefas implementando os itens e atualizando checkboxes para `[x]`.
- Comitar e fazer push para `main`, acompanhando a execução do CI remoto no GitHub Actions até 100% verde.
- Sincronizar e arquivar a change via OpenSpec CLI (`openspec archive trip-core-and-capacity-guards`).
