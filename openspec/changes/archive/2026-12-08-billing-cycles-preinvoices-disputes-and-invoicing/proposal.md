# Proposal: Billing Cycles, Pre-Invoices, Disputes, Adjustments & Partial Invoicing (M11.2 — Fechamento M11)

## Why
Com contratos versionados e a DSL declarativa em `BigInt` prontos em M11.1 (`0024`), o fechamento do **Milestone M11 — Contracts & Billing** exige o pipeline financeiro completo previsto em `billing-plataforma-transporte.md` e `data-model-plataforma-transporte.md`: medição idempotente de fatos operacionais reais (`Trip` concluídas), pré-faturamento auditável, revisão/contestação isolada por empresa cliente sem jamais alterar fatos operacionais nem editar valores originais silenciosamente, ajustes append-only e faturamento parcial (`Invoice`).

## What Changes
1. **Migration `0025_billing_cycles_preinvoices_and_invoices.sql`** criando o schema `billing` (Seções 34, 35 e 38 do Data Model oficial) com RLS estrito (`ENABLE` + `FORCE ROW LEVEL SECURITY`) e FKs compostas tenant-aware:
   - `billing.billing_cycles` (`UNIQUE (tenant_id, contract_id, period_start, period_end)`, status `OPEN` → `CALCULATING` → `REVIEW` → `APPROVED` / `PARTIAL` → `CLOSED`).
   - `billing.pre_invoices` (`subtotal`, `adjustments`, `total` `numeric(19,4)`, `currency_code`, `calculation_cutoff_at`).
   - `billing.billing_items` (`numeric(19,4)`, `calculation_snapshot jsonb`, `UNIQUE (tenant_id, pre_invoice_id, source_type, source_id, billing_rule_id)` impedindo duplicação em retries; status `CALCULATED`, `APPROVED`, `DISPUTED`, `EXCLUDED`, `INVOICED`).
   - `billing.billing_disputes` (`OPEN` → `UNDER_REVIEW` → `ACCEPTED` / `REJECTED` → `RESOLVED`, preservação integral do item original).
   - `billing.financial_adjustments` (**append-only**, nunca edita o `BillingItem` original).
   - `billing.invoices` (`DRAFT`, `ISSUING`, `ISSUED`, `PARTIALLY_PAID`, `PAID`, `OVERDUE`, `CANCELLED`) e `billing.invoice_items` (`UNIQUE (tenant_id, billing_item_id)` garantindo que o mesmo `BillingItem` nunca seja faturado duas vezes!).
   - Seed RBAC (`billing:read`, `billing:calculate`, `billing:dispute:open`, `billing:dispute:resolve`, `billing:invoice:issue`, `billing:adjustment:create`).
2. **Domínio Puro e Orquestração no `BillingModule`**:
   - Entidades puras `BillingCycle`, `PreInvoice`, `BillingItem`, `BillingDispute`, `FinancialAdjustment` e `Invoice`.
   - `BillingCycleService`:
     - Gera/recalcula pré-fatura de forma **100% idempotente** lendo fatos operacionais reais (`transport.trips` com `status = 'COMPLETED'`, contagem de passageiros embarcados/transportados, distância do `route_plans` ativo e categoria do veículo alocado) dentro do período `[period_start, period_end)`, sem jamais mutar `transport.trips`. Retry sobre o mesmo ciclo/cutoff não duplica `BillingItems`!
     - Revisão pelo cliente isolada por `client_company_id` (gate multi-company): aprovar pré-fatura ou abrir contestação (`BillingDispute`).
     - Resolução de contestação: se `ACCEPTED`, mantém o `BillingItem` original intacto e cria `billing.financial_adjustments` append-only (crédito/desconto) ou marca exclusão auditada (`EXCLUDED`), recalculando `pre_invoices.adjustments` e `total` em `BigInt`.
     - Faturamento parcial (`issueInvoiceFromPreInvoice`): fatura exclusivamente os itens elegíveis (`CALCULATED`/`APPROVED`, nunca `DISPUTED`/`EXCLUDED`/`INVOICED`), vinculando via `billing.invoice_items` e mantendo itens contestados no ciclo original; retry não gera cobrança duplicada.
   - Endpoints REST em `BillingController` (`/billing/cycles`, `/billing/cycles/:id/calculate`, `/billing/pre-invoices/:id`, `/billing/pre-invoices/:id/approve`, `/billing/items/:id/disputes`, `/billing/disputes/:id/resolve`, `/billing/pre-invoices/:id/invoices`, `/billing/invoices/:id/issue`).
3. **Testes Unitários e de Integração PostgreSQL com RLS Real**:
   - Cobertura completa dos 4 gates de M11: histórico reproduzível, mudança contratual não altera passado, contestação não altera fato operacional nem apaga valor original, retry idempotente não duplica cobrança, faturamento parcial e isolamento multi-tenant/multi-company.

## Fora de Escopo (Fica para M12)
- Integração com providers fiscais NFS-e (`FiscalProviderPort`) e providers de pagamento PIX/boleto (`PaymentProviderPort`, `billing.charges`, `billing.payments`, `billing.reconciliations`) ficam no **Milestone M12**.

## Documentos Arquiteturais Afetados
- `billing-plataforma-transporte.md` (Seções 1, 2, 9–21).
- `data-model-plataforma-transporte.md` (Seções 34, 35, 38).
- `implementation-plan-plataforma-transporte.md` (Seção 16 — Milestone M11).
- Confirmado: nenhuma alteração silenciosa na arquitetura aprovada.
