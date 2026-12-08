# Tasks: Billing Cycles, Pre-Invoices, Disputes, Adjustments & Partial Invoicing (M11.2)

- [x] 1. Criar migration `infrastructure/migrations/0025_billing_cycles_preinvoices_and_invoices.sql` com schema `billing` e tabelas `billing_cycles`, `pre_invoices`, `billing_items`, `billing_disputes`, `financial_adjustments`, `invoices`, `invoice_items`, RLS estrito, FKs compostas tenant-aware e seed RBAC; atualizar `apps/api/test/migration-runner.integration-spec.ts`.
- [x] 2. Implementar entidades de domínio puras em `apps/api/src/modules/billing/domain/billing-cycle.entity.ts` e interface `billing.repository.ts`.
- [x] 3. Implementar `PostgresBillingRepository`, `BillingCycleService` (cálculo idempotente sobre fatos reais de `transport.trips`, gate multi-company, contestações, ajustes append-only, faturamento parcial, Outbox + auditoria) e `BillingController`, registrando no `BillingModule`.
- [x] 4. Implementar testes unitários (`billing-cycles.spec.ts`) e testes de integração PostgreSQL com RLS real (`billing-cycles.integration-spec.ts`) cobrindo todos os gates do Milestone M11.
- [x] 5. Validar localmente (`tsc --noEmit`, `lint:api`, `build:api`, `test:api`, `lint:web`, `build:web`, `openspec validate --strict`), commitar M11.1 + M11.2, verificar CI remoto 100% verde (27/27 suítes com RLS real) e arquivar M11.1 + M11.2 fechando o Milestone M11.
