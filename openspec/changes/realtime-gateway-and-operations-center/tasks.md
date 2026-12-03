# Tasks

## 1. Schema e Migrations

- [x] 1.1 Criar migration `infrastructure/migrations/0017_ops_alerts_and_retention.sql` com `tracking.operational_alerts`, `tracking.retention_policies`, RLS obrigatório e seed RBAC (`ops:read`, `ops:alerts:write`, `ops:realtime:subscribe`, `ops:retention:admin`).
- [x] 1.2 Atualizar `apps/api/test/migration-runner.integration-spec.ts` para validar as novas tabelas em `tracking`.

## 2. Domínio de Alertas e Subscrições Realtime

- [x] 2.1 Implementar `OperationalAlert` e `RealtimeChannelParser`/envelope em `apps/api/src/modules/operations-center/domain` e testes unitários em `apps/api/test/operations-center.spec.ts`.

## 3. Infraestrutura, Aplicação e API REST

- [x] 3.1 Implementar `PostgresOperationsCenterRepository`, `OperationsCenterService`, `RealtimeGatewayService`, `OperationsCenterController` e `OperationsCenterModule`, registrando em `apps/api/src/app.module.ts`.

## 4. Testes de Integração e Verificação

- [x] 4.1 Implementar `apps/api/test/operations-center.integration-spec.ts` (read models do CCO, ciclo de alertas, autorização realtime passageiro vs operador, expurgo LGPD isolado por tenant) e validar lint/build/test.
