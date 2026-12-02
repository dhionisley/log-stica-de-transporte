# Tasks

## 1. Schema e Migrations de Banco de Dados

- [x] 1.1 Criar migration `infrastructure/migrations/0011_transport_requests_and_versioning.sql` com schema `transport`, tabelas `transport.transport_requests`, `transport.transport_request_versions`, `transport.requested_passengers` e `transport.request_version_changes`, RLS obrigatório via `app.tenant_id`, FKs compostas tenant-aware e permissões seed (`transport_requests:read`, `transport_requests:write`, `transport_requests:review`, `transport_requests:admin`), verificando sintaxe SQL e constraints.
- [x] 1.2 Atualizar teste de runner de migrações em `apps/api/test/migration-runner.integration-spec.ts` para incluir a migração 0011 e verificar a estrutura das tabelas criadas.

## 2. Camada de Domínio de Solicitações, Versões Imutáveis e Diff

- [x] 2.1 Modelar agregado `TransportRequest`, entidades imutáveis `TransportRequestVersion`, `RequestedPassenger` e `RequestVersionChange`, com máquina de estados (`DRAFT`, `SUBMITTED`, `CONFIRMED`, `REJECTED`, `CANCELLED`) e guarda de `review invalidation` em `apps/api/src/modules/transport-requests/domain`.
- [x] 2.2 Implementar motor de domínio `RequestVersionDiffCalculator` em `apps/api/src/modules/transport-requests/domain/request-version-diff.calculator.ts`, verificando máquina de estados, diff estruturado e review invalidation por meio de testes unitários em `apps/api/test/transport-requests.spec.ts`.

## 3. Camada de Infraestrutura e Persistência Postgres

- [x] 3.1 Implementar `PostgresTransportRequestRepository` em `apps/api/src/modules/transport-requests/infrastructure/postgres-transport-request.repository.ts` com isolamento RLS, concorrência otimista (`version`), persistência imutável de versões, passageiros e diffs e filtro multi-company.

## 4. Camada de Aplicação, Serviços e Transactional Outbox

- [x] 4.1 Implementar `TransportRequestManagementService` em `apps/api/src/modules/transport-requests/application/transport-request-management.service.ts` para criação, submissão, revisão imutável com cálculo de diff, confirmação com `expectedVersionNo`, rejeição, cancelamento, publicação atômica no Transactional Outbox e auditoria append-only.

## 5. Endpoints REST e Módulo NestJS

- [x] 5.1 Criar DTOs com validação Zod e `TransportRequestController` em `apps/api/src/modules/transport-requests/controllers/transport-request.controller.ts` cobrindo `POST /transport-requests`, `POST /:id/revisions`, `POST /:id/submit`, `POST /:id/confirm`, `POST /:id/reject`, `POST /:id/cancel`, `GET /:id/versions` e `GET /:id/versions/:versionNo/diff`.
- [x] 5.2 Criar `TransportRequestsModule` e registrar em `apps/api/src/app.module.ts`, verificando compilação do backend via `pnpm build:api`.

## 6. Testes de Integração e Fechamento do Milestone M3

- [x] 6.1 Implementar suíte de testes de integração em `apps/api/test/transport-requests.integration-spec.ts` cobrindo versionamento imutável, cálculo de diff estruturado, invalidação de revisão concorrente (`STALE_REQUEST_VERSION`), confirmação, rejeição, gate multi-company e isolamento entre tenants.
- [x] 6.2 Executar suíte completa de qualidade e testes (`pnpm test:api`, `pnpm lint:api`, `pnpm build:api`, `pnpm lint:web`, `pnpm build:web`) garantindo conformidade total e prontidão do Milestone M3.

## Workflow follow-up

- Apresentar proposta validada ao usuário para aprovação formal.
- Aplicar tarefas implementando os itens e atualizando checkboxes para `[x]`.
- Comitar e fazer push para `main`, acompanhando a execução do CI remoto no GitHub Actions até 100% verde.
- Sincronizar e arquivar a change via OpenSpec CLI (`openspec archive transport-requests-and-versioning`).
- Registrar o fechamento do Milestone M3 (`Services + Transport Requests`) no status do projeto.
