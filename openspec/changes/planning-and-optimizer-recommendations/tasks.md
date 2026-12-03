# Tasks

## 1. Schema e Migrations de Banco de Dados

- [x] 1.1 Criar migration `infrastructure/migrations/0013_transport_planning_and_recommendations.sql` com tabelas `transport.route_plans` (PostGIS `geometry(LineString, 4326)` + índice GIST), `transport.planning_snapshots`, `transport.optimization_recommendations`, `transport.recommendation_applications` e coluna `route_plan_id` em `transport.trips`, RLS via `app.tenant_id`, FKs compostas tenant-aware e permissões seed (`planning:read`, `planning:run`, `planning:review`, `planning:apply`), verificando sintaxe SQL e constraints.
- [x] 1.2 Atualizar teste de runner de migrações em `apps/api/test/migration-runner.integration-spec.ts` para incluir a migração 0013 e verificar as novas tabelas no schema `transport`.

## 2. Camada de Domínio de Planos de Rota, OptimizerPort e Recomendações

- [x] 2.1 Modelar entidades `RoutePlan`, `PlanningSnapshot` (com hash SHA-256 determinístico), `OptimizationRecommendation` (máquina de estados `GENERATED` → `UNDER_REVIEW` → `APPROVED` → `APPLIED` / `REJECTED` / `EXPIRED` / `STALE` / `FAILED_APPLICATION`) e `RecommendationApplication` em `apps/api/src/modules/planning/domain`.
- [x] 2.2 Definir porta `IOptimizerPort` e implementar `DeterministicOptimizerAdapter` em `apps/api/src/modules/planning/domain/deterministic-optimizer.adapter.ts` usando `EligibilityService` e estratégia best-fit de capacidade com diagnóstico explícito de `INFEASIBLE`, verificando invariantes com testes unitários em `apps/api/test/planning.spec.ts`.

## 3. Camada de Infraestrutura e Persistência Postgres PostGIS

- [x] 3.1 Implementar `PostgresPlanningRepository` em `apps/api/src/modules/planning/infrastructure/postgres-planning.repository.ts` com isolamento RLS, lock otimista (`version`), persistência PostGIS `LineString` de `route_plans` preservando histórico (`SUPERSEDED`) e persistência de snapshots, recomendações e aplicações.

## 4. Camada de Aplicação, Human-in-the-Loop e Timeline da Viagem

- [x] 4.1 Implementar `PlanningManagementService` em `apps/api/src/modules/planning/application/planning-management.service.ts` para registro histórico de planos de rota, geração de snapshots e recomendações sem mutar viagens, revisão, rejeição, aprovação com revalidação de estado e detecção de `STALE`, consulta de timeline consolidada da viagem, publicação atômica no Transactional Outbox e auditoria append-only.

## 5. Endpoints REST e Módulo NestJS

- [x] 5.1 Criar DTOs com validação Zod e `PlanningController` em `apps/api/src/modules/planning/controllers/planning.controller.ts` cobrindo `POST /planning/trips/:tripId/route-plans`, `GET /planning/trips/:tripId/route-plans`, `GET /planning/trips/:tripId/timeline`, `POST /planning/trips/:tripId/recommend-resources`, `GET /planning/recommendations`, `GET /planning/recommendations/:id`, `POST /planning/recommendations/:id/review`, `POST /planning/recommendations/:id/approve`, e `POST /planning/recommendations/:id/reject`.
- [x] 5.2 Criar `PlanningModule` e registrar em `apps/api/src/app.module.ts`, verificando compilação do backend via `pnpm build:api`.

## 6. Testes de Integração e Fechamento do Milestone M4

- [x] 6.1 Implementar suíte de testes de integração em `apps/api/test/planning.integration-spec.ts` cobrindo histórico não-destrutivo de `route_plans` com PostGIS, geração de recomendações sem alterar `Trip`, aprovação human-in-the-loop aplicando mudança na viagem, proteção de recomendação `STALE` quando a viagem muda antes da aprovação, rejeição auditada e timeline consolidada da viagem.
- [x] 6.2 Executar suíte completa de qualidade e testes (`pnpm test:api`, `pnpm lint:api`, `pnpm build:api`, `pnpm lint:web`, `pnpm build:web`) garantindo conformidade total e fechamento do Milestone M4.

## Workflow follow-up

- Apresentar proposta validada ao usuário para aprovação formal.
- Aplicar tarefas implementando os itens e atualizando checkboxes para `[x]`.
- Comitar e fazer push para `main`, acompanhando a execução do CI remoto no GitHub Actions até 100% verde.
- Sincronizar e arquivar a change via OpenSpec CLI (`openspec archive planning-and-optimizer-recommendations`).
- Registrar o fechamento do Milestone M4 (`Planning + Trip Core`) no status do projeto.
