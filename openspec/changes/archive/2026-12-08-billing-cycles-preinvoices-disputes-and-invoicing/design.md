# Design: Billing Cycles, Pre-Invoices, Disputes, Adjustments & Partial Invoicing (M11.2)

## Princípios Financeiros e Idempotência
1. **Separação Estrita (Seção 2 de `billing.md`)**: O módulo `billing` apenas lê `transport.trips`, `transport.trip_passengers`, `transport.vehicle_assignments`, `fleet.vehicles` e `transport.route_plans` para montar `BillableOperationalFact`. Jamais escreve nas tabelas operacionais.
2. **Idempotência de Pré-Faturamento**:
   - `billing.billing_cycles` possui `UNIQUE (tenant_id, contract_id, period_start, period_end)`.
   - `billing.billing_items` possui `UNIQUE (tenant_id, pre_invoice_id, source_type, source_id, billing_rule_id)`. Ao re-executar `calculatePreInvoice` (retry), itens já gerados para o mesmo fato e regra são preservados sem duplicação.
3. **Imutabilidade de Contestações e Ajustes Append-Only**:
   - Abrir uma contestação muda `billing_items.status` para `DISPUTED` e cria uma linha em `billing.billing_disputes`, preservando `amount` e `calculation_snapshot` originais.
   - Aceitar uma contestação com valor de ajuste cria um registro append-only em `billing.financial_adjustments` (`CREDIT_NOTE` / `DISPUTE_ADJUSTMENT`, valor negativo ou positivo conforme ajuste) ou marca o item como `EXCLUDED`, sem nunca sobrescrever `billing_items.amount`.
4. **Faturamento Parcial e Proteção contra Cobrança Duplicada**:
   - `issueInvoiceFromPreInvoice` seleciona apenas itens não contestados, não excluídos e ainda não faturados (`status IN ('CALCULATED', 'APPROVED')`).
   - `billing.invoice_items` possui `UNIQUE (tenant_id, billing_item_id)` no banco + verificação de domínio: um item faturado muda para `INVOICED` e não pode ser incluído em outra fatura.
   - Se restarem itens `DISPUTED` na pré-fatura, o ciclo transita para `PARTIAL`; quando todos os itens faturáveis forem faturados (ou excluídos), transita para `CLOSED`.
5. **Isolamento Multi-Company e Multitenant**:
   - Todas as 7 novas tabelas do schema `billing` possuem `ENABLE` + `FORCE ROW LEVEL SECURITY` com política `app.tenant_id` (e `billing` já está incluído em `rls-test-pool.ts`).
   - Operações de revisão/contestação do cliente aceitam `actingClientCompanyId` e bloqueiam com `BILLING_CLIENT_ACCESS_DENIED` se a empresa cliente não for a contratante do ciclo.
