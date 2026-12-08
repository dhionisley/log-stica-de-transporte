# Proposal: Versioned Commercial Contracts & Controlled Billing DSL (M11.1)

## Why
Para entregar o **Milestone M11 — Contracts & Billing** conforme `billing-plataforma-transporte.md` e `data-model-plataforma-transporte.md`, toda cobrança da plataforma precisa responder exatamente qual contrato, qual versão vigente e qual regra determinística originaram cada centavo, garantindo que alterações contratuais futuras nunca alterem silenciosamente o faturamento passado e proibindo execução de código arbitrário fornecido por tenants.

## What Changes
1. **Migration `0024_crm_contracts_and_billing_rules.sql`** no schema `crm` (Seção 9 do Data Model oficial) com RLS estrito (`ENABLE` + `FORCE ROW LEVEL SECURITY`) e FKs compostas tenant-aware:
   - `crm.contracts`: contrato comercial vinculado a `crm.client_companies` (`contract_number`, `status`: `DRAFT` | `ACTIVE` | `SUSPENDED` | `TERMINATED`, `version`).
   - `crm.contract_versions`: versões imutáveis após ativação (`UNIQUE (tenant_id, contract_id, version_number)`, `valid_from`, `valid_to`, `billing_cycle_type`: `WEEKLY` | `BIWEEKLY` | `MONTHLY` | `CUSTOM`, `currency_code`, `status`: `DRAFT` | `ACTIVE` | `SUPERSEDED` | `EXPIRED`, `rules_snapshot jsonb`).
   - `crm.billing_rules`: regras normalizadas vinculadas à versão (`rule_type`: `PER_PASSENGER` | `PER_TRIP` | `PER_KM` | `PER_VEHICLE_DAY` | `PER_TIME` | `FIXED` | `COMPOSITE`, `priority`, `parameters jsonb`, `status`).
   - Seed RBAC (`contracts:read`, `contracts:write`, `contracts:activate`).
2. **Domínio Puro (`apps/api/src/modules/billing/domain/`)**:
   - `MoneyDecimal` (aritmética exata com `BigInt` escalado em 4 casas decimais — **nunca `float`** — e política explícita de arredondamento `HALF_UP` | `HALF_EVEN` | `UP` | `DOWN` conforme Seções 12 e 13 de `billing.md`).
   - Agregados `Contract`, `ContractVersion` e `BillingRule` com validação estrita da DSL declarativa controlada (rejeitando fórmulas/código arbitrário e dimensões não suportadas), detecção de ambiguidade entre regras conflitantes na mesma prioridade/dimensão antes da ativação (Seção 8) e imutabilidade garantida após ativação.
   - Motor `BillingRuleEvaluator`: avalia regras simples e compostas (`BASE + PER_PASSENGER + EXCESS_KM`, etc.) produzindo `BillingFactSnapshot` + `CalculationProvenance` com intermediário não-arredondado, modo de arredondamento e subtotal/total exatos.
3. **Aplicação, Persistência e API (`BillingModule` + `ContractController`)**:
   - `PostgresContractRepository`, `ContractManagementService` (Outbox + `audit.audit_records` na mesma transação) e endpoints REST (`/contracts`, `/contracts/:id/versions`, `/contracts/:id/versions/:versionId/activate`, `/contracts/:id/effective`, `/contracts/:id/simulate`).

## Fora de Escopo (Fica para M11.2 e M12)
- Ciclos de faturamento, pré-faturas, `BillingItems`, contestações (`BillingDispute`), `FinancialAdjustments` append-only e faturamento parcial (`Invoice`) ficam no incremento **M11.2**.
- Emissão fiscal NFS-e (`FiscalProviderPort`) e cobrança/pagamentos PIX/boleto (`PaymentProviderPort`) ficam no **Milestone M12**.

## Documentos Arquiteturais Afetados
- `billing-plataforma-transporte.md` (Seções 1, 3–13).
- `data-model-plataforma-transporte.md` (Seção 9 — `crm.contracts`, `crm.contract_versions`, `crm.billing_rules`).
- Confirmado: nenhuma alteração silenciosa na arquitetura aprovada.
