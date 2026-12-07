# Proposal: Breakdown Contingency & Human-in-the-Loop Replanning (M9.2)

## Why

Quando um veículo sofre pane mecânica ou acidente durante uma viagem (`CONFIRMED` ou `IN_PROGRESS`), a central de operações precisa reagir rapidamente sem violar regras de elegibilidade, capacidade física ou histórico de alocações. O sistema deve analisar a frota elegível disponível, recomendar substituição por veículo único (`REPLACE_VEHICLE`) ou divisão de passageiros entre múltiplos veículos (`SPLIT_TRIP`), e executar a contingência **somente após aprovação humana explícita** preservando toda a trilha histórica de alocações.

## What Changes

- **Schema `safety` (Migration `0022`)**:
  - `safety.contingency_plans`: ciclo `OPEN` → `RECOMMENDED` → `APPROVED` → `EXECUTED` / `CANCELLED`, vinculando `trip_id`, `occurrence_id` (opcional), `broken_vehicle_id`, `strategy` (`REPLACE_VEHICLE` | `SPLIT_TRIP` | `MANUAL_INTERVENTION`), `recommended_allocations jsonb`, `approved_by`, `approved_at`, `executed_at`, `version`, RLS + `FORCE ROW LEVEL SECURITY` e seed RBAC (`safety:contingency:manage`).
- **Expansão de `apps/api/src/modules/safety`**:
  - Motor determinístico de recomendação de contingência (`ContingencyPlanner`): consulta veículos `ACTIVE`/`AVAILABLE` do tenant (excluindo o veículo quebrado), avalia se existe veículo único com capacidade `>= passageiros ativos` (`REPLACE_VEHICLE` best-fit) ou se precisa dividir passageiros em 2+ veículos disponíveis (`SPLIT_TRIP`) ou marcar `MANUAL_INTERVENTION` se a soma da capacidade disponível for insuficiente.
  - Fluxo human-in-the-loop:
    - `POST /contingencies/breakdown` (abre plano + gera recomendação sem mutar a `Trip`)
    - `POST /contingencies/:id/approve` (registra aprovação humana auditada)
    - `POST /contingencies/:id/execute` (somente após `APPROVED`: bloqueia o veículo avariado como `OUT_OF_SERVICE`, substitui `vehicle_assignments` de forma append-only com `REPLACED` + `effective_to` em caso de `REPLACE_VEHICLE`, ou registra o plano de divisão auditado em `SPLIT_TRIP`, emite `BreakdownContingencyExecuted` no Outbox e grava auditoria).

## Impact

- Fecha integralmente o **Milestone M9** (Safety, Occurrences, Emergency/SOS & Breakdown Contingency).
