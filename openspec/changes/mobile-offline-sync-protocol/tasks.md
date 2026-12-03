# Tasks

## 1. Schema e Migrations

- [x] 1.1 Criar migration `infrastructure/migrations/0015_mobile_offline_sync.sql` com `integration.mobile_devices` e `integration.mobile_commands`, RLS obrigatório, constraint `UNIQUE (tenant_id, client_event_id)` e seed RBAC (`mobile_sync:read`, `mobile_sync:write`).
- [x] 1.2 Atualizar `apps/api/test/migration-runner.integration-spec.ts` para validar as novas tabelas em `integration`.

## 2. Domínio de Offline Sync

- [x] 2.1 Implementar tipos, classificação de anomalias de relógio, parsing/validação de cursor e política de reconciliação semântica em `apps/api/src/modules/mobile-sync/domain` e testes unitários em `apps/api/test/mobile-sync.spec.ts`.

## 3. Infraestrutura, Aplicação e API REST

- [x] 3.1 Implementar `PostgresMobileSyncRepository`, `MobileSyncService`, `MobileSyncController` e `MobileSyncModule` (integrando com `BoardingManagementService`) e registrar em `apps/api/src/app.module.ts`.

## 4. Testes de Integração e Verificação

- [x] 4.1 Implementar `apps/api/test/mobile-sync.integration-spec.ts` (OperationPackage minimizado Driver/Passenger, deduplicação idempotente, batch com conflito parcial, full resync) e rodar `pnpm lint:api`, `pnpm build:api`, `pnpm test:api`, `pnpm lint:web`, `pnpm build:web`.
