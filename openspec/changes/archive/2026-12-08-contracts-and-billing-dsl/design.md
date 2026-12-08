# Design: Versioned Commercial Contracts & Controlled Billing DSL (M11.1)

## Aritmética Monetária Exata (Sem Float)
- `MoneyDecimal` opera exclusivamente em `BigInt` escalado por `10^4` (4 casas decimais, alinhado a `numeric(19,4)` no PostgreSQL).
- Multiplicação `(quantity * unitPrice)` retém precisão intermediária exata em `10^8` (`unroundedAmount`) e aplica a política explícita de arredondamento (`HALF_UP` padrão, `HALF_EVEN`, `UP`, `DOWN`) para 2 casas decimais (`amount` final de moeda) ou 4 casas conforme contrato, registrando `unroundedIntermediate`, `roundingMode` e `roundedResult` no `calculation_snapshot`.

## DSL Declarativa Controlada e Detecção de Ambiguidade
- Tipos de regra suportados: `PER_PASSENGER`, `PER_TRIP`, `PER_KM`, `PER_VEHICLE_DAY`, `PER_TIME`, `FIXED`, `COMPOSITE`.
- Dimensões de condição permitidas (whitelist estrita): `vehicleCategories`, `distanceSource` (`PLANNED` | `ACTUAL`), `includedKm` (para km excedente), `serviceTypes`. Chaves desconhecidas ou expressões arbitrárias são rejeitadas com `INVALID_BILLING_DSL`.
- Na ativação de uma `ContractVersion`:
  1. Valida que existe pelo menos 1 regra ativa;
  2. Detecta ambiguidade: duas regras ativas com o mesmo `ruleType`, mesma `priority` e interseção não-vazia de condições (`vehicleCategories`) bloqueiam ativação (`AMBIGUOUS_BILLING_RULES`);
  3. Congela `rules_snapshot` JSONB imutável na `ContractVersion` e rejeita qualquer mutação posterior (`CONTRACT_VERSION_IMMUTABLE`);
  4. Regras de vigência (`valid_from`, `valid_to`) impedem sobreposição temporal entre duas versões `ACTIVE` do mesmo contrato: ao ativar uma nova versão que começa em `T`, versões ativas anteriores abertas são fechadas (`valid_to = T`) ou marcadas `SUPERSEDED` se `valid_from >= T`, preservando integralmente o passado histórico!

## Isolamento Multitenant, Auditoria e Testes
- Todas as 3 tabelas em `crm` possuem `tenant_id NOT NULL`, `UNIQUE (tenant_id, id)`, FKs compostas tenant-aware e `ENABLE` + `FORCE ROW LEVEL SECURITY` com política `app.tenant_id`.
- Eventos no Outbox (`ContractCreated`, `ContractVersionCreated`, `ContractVersionActivated`) + `audit.audit_records` na mesma transação.
- Testes unitários provam exatidão `BigInt` (zero drift de float), regras compostas, detecção de ambiguidade, imutabilidade pós-ativação e resolução temporal de versão efetiva; testes de integração PostgreSQL com RLS real (`transport_app`) validam persistência, versionamento histórico e isolamento Tenant A × Tenant B.
