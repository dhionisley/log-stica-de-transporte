# Tasks

## 1. Schema e Migrations

- [x] 1.1 Criar migration `infrastructure/migrations/0021_safety_occurrences_and_sos.sql` criando schema `safety` com `occurrences`, `occurrence_evidence`, `occurrence_actions`, `emergencies`, `emergency_passenger_snapshot`, `emergency_actions`, RLS e seed RBAC.
- [x] 1.2 Atualizar `apps/api/test/migration-runner.integration-spec.ts` para validar as 6 tabelas no schema `safety`.

## 2. Domínio de Safety (Occurrences & SOS)

- [x] 2.1 Implementar `Occurrence` e `EmergencySos` em `apps/api/src/modules/safety/domain` e testes unitários em `apps/api/test/safety.spec.ts`.

## 3. Infraestrutura, Aplicação e API REST

- [x] 3.1 Implementar `PostgresSafetyRepository`, `SafetyManagementService`, `SafetyController` e `SafetyModule`, registrando em `apps/api/src/app.module.ts`.

## 4. Testes de Integração e Verificação

- [x] 4.1 Implementar `apps/api/test/safety.integration-spec.ts` (ocorrências, SOS idempotente, snapshot de passageiros a bordo, notificação imediata do motorista em SOS de passageiro, bloqueio de fechamento sem resolução, RLS) e validar lint/build/test.
