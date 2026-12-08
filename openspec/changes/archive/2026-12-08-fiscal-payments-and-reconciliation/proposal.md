# Proposal: Fiscal Provider Port, Payments (PIX/Boleto), Signed Webhooks & Reconciliation (M12)

## Why
Com contratos, pré-faturas e faturas (`Invoice`) operacionais no Milestone M11, o **Milestone M12 — Fiscal + Payments** completa o ciclo financeiro conforme `billing-plataforma-transporte.md` (Seções 21–33, BILL-07, BILL-08, BILL-09) e `implementation-plan-plataforma-transporte.md` (Seção 17): emissão fiscal NFS-e desacoplada e segura contra timeout, cobranças PIX e boleto via port/adapter, callbacks assinados e idempotentes e conciliação automática/manual com suporte a pagamento parcial e overpayment.

## What Changes
1. **Migration `0026_billing_fiscal_payments_and_reconciliation.sql`** criando schema `fiscal` e completando schema `billing` (Seções 36 e 37 do Data Model oficial) com RLS estrito (`ENABLE` + `FORCE ROW LEVEL SECURITY`) e FKs compostas tenant-aware:
   - `fiscal.fiscal_documents` (`UNIQUE (tenant_id, idempotency_key)` + proteção contra emissão duplicada em timeout).
   - `billing.charges` (`PIX`/`BOLETO`, `UNIQUE (tenant_id, provider, provider_charge_id)` parcial).
   - `billing.payments` (`UNIQUE (tenant_id, provider, provider_transaction_id)`).
   - `billing.payment_allocations` (suporte a 1:N e pagamento parcial sem exceder `payment.amount`).
   - `billing.reconciliations` (`AUTO` / `MANUAL` com motivo e ator auditados).
   - `billing.provider_webhook_receipts` (`UNIQUE (tenant_id, provider, provider_event_id)` para deduplicação idempotente de callbacks).
   - Seed RBAC (`fiscal:issue`, `fiscal:cancel`, `payments:charge:create`, `payments:reconcile:manual`, `payments:webhook:receive`).
2. **Ports & Adapters (`BILL-07`, `BILL-08`)**:
   - `IFiscalProviderPort` + `SimulatedNfseFiscalAdapter` (sem embutir regras municipais no domínio core).
   - `IPaymentProviderPort` + `SimulatedPixBoletoPaymentAdapter` (PIX, Boleto e validação HMAC-SHA256 com `timingSafeEqual`).
3. **Aplicação e API (`FiscalAndPaymentsService` + `FiscalPaymentsController`)**:
   - Emissão fiscal idempotente com consulta `getStatus` após `TIMEOUT_UNKNOWN` antes de qualquer retry (evita NFS-e duplicada).
   - Geração de cobranças PIX/Boleto vinculadas à `Invoice`.
   - Ingestão de webhooks assinados com verificação HMAC, deduplicação idempotente, normalização em `billing.payments` e auto-reconciliação (pagamento parcial, integral e classificação de overpayment sem apagar saldo excedente).
   - Conciliação manual auditada (`reason` obrigatório, validação estrita de saldo disponível do pagamento, Outbox + `audit.audit_records`).

## Fora de Escopo (Fica para M13/M14)
- Integração com credenciais reais de gateways de pagamento ou prefeituras específicas (Open Decision da Seção 49 de `billing.md`).
- Analytics/KPIs financeiros e API pública/webhooks de saída (ficam no **Milestone M13**).

## Documentos Arquiteturais Afetados
- `billing-plataforma-transporte.md` (Seções 21–33, 37, 44–48).
- `data-model-plataforma-transporte.md` (Seções 36 e 37).
- `implementation-plan-plataforma-transporte.md` (Seção 17 — Milestone M12).
- Confirmado: nenhuma alteração silenciosa na arquitetura aprovada.
