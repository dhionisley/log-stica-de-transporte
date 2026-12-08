# Tasks: Versioned Commercial Contracts & Controlled Billing DSL (M11.1)

- [x] 1. Criar migration `infrastructure/migrations/0024_crm_contracts_and_billing_rules.sql` (`crm.contracts`, `crm.contract_versions`, `crm.billing_rules`, RLS estrito, FKs compostas, seed RBAC) e atualizar `apps/api/test/migration-runner.integration-spec.ts`.
- [x] 2. Implementar domínio puro em `apps/api/src/modules/billing/domain/`: `money-decimal.vo.ts`, `billing.types.ts`, `contract.entity.ts`, `billing-rule-evaluator.service.ts` e `contract.repository.ts`.
- [x] 3. Implementar `PostgresContractRepository`, `ContractManagementService` (Outbox + auditoria), `ContractController` e `BillingModule`, registrando `BillingModule` em `apps/api/src/app.module.ts`.
- [x] 4. Implementar testes unitários (`contracts-billing-dsl.spec.ts`) e testes de integração PostgreSQL com RLS real (`contracts-billing-dsl.integration-spec.ts`).
- [x] 5. Validar localmente (`tsc --noEmit`, `lint:api`, `build:api`, `test:api` e `openspec validate --strict`).
