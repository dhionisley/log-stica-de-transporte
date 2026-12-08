# Tasks: Fiscal Provider Port, Payments (PIX/Boleto), Signed Webhooks & Reconciliation (M12)

- [x] 1. Criar migration `infrastructure/migrations/0026_billing_fiscal_payments_and_reconciliation.sql` (`fiscal.fiscal_documents`, `billing.charges`, `billing.payments`, `billing.payment_allocations`, `billing.reconciliations`, `billing.provider_webhook_receipts`, RLS estrito, FKs compostas, seed RBAC) e atualizar `apps/api/test/migration-runner.integration-spec.ts`.
- [x] 2. Implementar ports (`fiscal-provider.port.ts`, `payment-provider.port.ts`), adapters iniciais (`simulated-nfse-fiscal.adapter.ts`, `simulated-pix-boleto-payment.adapter.ts`) e entidades/repositório (`fiscal-payments.types.ts`, `fiscal-payments.repository.ts`, `postgres-fiscal-payments.repository.ts`).
- [x] 3. Implementar `FiscalAndPaymentsService` e `FiscalPaymentsController`, registrando no `BillingModule`.
- [x] 4. Implementar testes unitários (`fiscal-payments.spec.ts`) e testes de integração PostgreSQL com RLS real (`fiscal-payments.integration-spec.ts`) cobrindo todos os gates de M12.
- [x] 5. Validar localmente (`tsc --noEmit`, `lint:api`, `build:api`, `test:api`, `lint:web`, `build:web`, `openspec validate --strict`), commitar, validar CI remoto 100% verde (28/28 suítes com RLS real) e arquivar M12.
