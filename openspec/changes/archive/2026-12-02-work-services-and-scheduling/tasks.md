# Tasks

## 1. Schema e Migrations de Banco de Dados

- [x] 1.1 Criar migration `infrastructure/migrations/0010_service_work_services_and_scheduling.sql` com tabelas `service.work_services`, `service.service_acceptances` e `service.withdrawal_requests`, RLS obrigatório via `app.tenant_id`, FKs compostas, controle de versão otimista e permissões seed (`services:read`, `services:write`, `services:admin`, `services:accept`), verificando a sintaxe SQL e integridade das constraints.
- [x] 1.2 Atualizar teste de runner de migrações em `apps/api/test/migration-runner.integration-spec.ts` para incluir a migração 0010 e verificar a estrutura das tabelas via `pnpm test:api`.

## 2. Camada de Domínio de Serviços de Trabalho e Prevenção de Conflitos

- [x] 2.1 Modelar agregado `WorkService`, tipos de status (`WorkServiceStatus`), máquina de estados e eventos de domínio em `apps/api/src/modules/work-services/domain/work-service.entity.ts`.
- [x] 2.2 Modelar entidades `ServiceAcceptance` e `WithdrawalRequest` com validação de prazos e justificativas em `apps/api/src/modules/work-services/domain`.
- [x] 2.3 Implementar motor de domínio `SchedulingConflictDetector` em `apps/api/src/modules/work-services/domain/scheduling-conflict-detector.ts` com validação de sobreposição temporal e intervalo mínimo de deslocamento, verificando regras e invariantes através de testes unitários em `apps/api/test/work-services.spec.ts`.

## 3. Camada de Infraestrutura e Persistência Postgres

- [x] 3.1 Implementar `PostgresWorkServiceRepository` em `apps/api/src/modules/work-services/infrastructure/postgres-work-service.repository.ts` com isolamento RLS, concorrência otimista (`version`) e queries filtradas por empresa cliente e colaborador.

## 4. Camada de Aplicação, Serviços e Transactional Outbox

- [x] 4.1 Implementar `WorkServiceManagementService` em `apps/api/src/modules/work-services/application/work-service-management.service.ts` com oferta de escala, aceite tempestivo, recusa, solicitação e aprovação de desistência, publicação atômica no Transactional Outbox e auditoria append-only.

## 5. Endpoints REST e Módulo NestJS

- [x] 5.1 Criar DTOs com validação Zod e `WorkServiceController` em `apps/api/src/modules/work-services/controllers/work-service.controller.ts`, protegidos por RBAC e autenticação JWT.
- [x] 5.2 Criar `WorkServicesModule` e registrar em `apps/api/src/app.module.ts`, verificando compilação do backend via `pnpm build:api`.

## 6. Testes de Integração e Verificação Completa

- [x] 6.1 Implementar suíte de testes de integração em `apps/api/test/work-services.integration-spec.ts` cobrindo ciclo de vida de escalas, aceite/recusa, desistência auditada, bloqueio de sobreposição de horários e isolamento multi-company.
- [x] 6.2 Executar suíte completa de qualidade e testes (`pnpm test:api`, `pnpm lint:api`, `pnpm build:api`, `pnpm lint:web`, `pnpm build:web`) garantindo conformidade total.

## Workflow follow-up

- Apresentar proposta validada ao usuário para aprovação formal.
- Aplicar tarefas implementando os itens e atualizando checkboxes para `[x]`.
- Comitar e fazer push para `main`, acompanhando a execução do CI remoto no GitHub Actions até 100% verde.
- Sincronizar e arquivar a change via OpenSpec CLI (`openspec archive work-services-and-scheduling`).
