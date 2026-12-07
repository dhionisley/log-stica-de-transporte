# Design: Breakdown Contingency & Replanning (M9.2)

- **Migration `0022_safety_breakdown_contingency.sql`**: tabela `safety.contingency_plans` com RLS + FORCE RLS, FKs compostas para `transport.trips` e `fleet.vehicles`, constraint de status (`OPEN`, `RECOMMENDED`, `APPROVED`, `EXECUTED`, `CANCELLED`) e seed RBAC `safety:contingency:manage`.
- **Domínio Puro (`apps/api/src/modules/safety/domain/contingency-plan.entity.ts`)**:
  - `computeBreakdownRecommendation(passengerCount, availableVehicles)`:
    1. Filtra veículos `ACTIVE` + `AVAILABLE` diferentes do `brokenVehicleId`.
    2. Procura veículo único com `capacity >= passengerCount` (menor capacidade suficiente = *best-fit*) → `REPLACE_VEHICLE`.
    3. Caso nenhum veículo único comporte, ordena por maior capacidade decrescente e aloca greedy até cobrir `passengerCount` → `SPLIT_TRIP`.
    4. Se capacidade total insuficiente → `MANUAL_INTERVENTION`.
  - `ContingencyPlan`: `RECOMMENDED -> APPROVED -> EXECUTED` (impede `execute()` sem `APPROVED`!).
- **Aplicação (`ContingencyService` + `ContingencyController` em `SafetyModule`)**:
  - Transação única com `set_config('app.tenant_id', $1, true)` bloqueando o veículo quebrado (`OUT_OF_SERVICE`), encerrando a alocação anterior (`status = 'REPLACED', effective_to = now`) e inserindo a nova alocação `ACTIVE` preservando histórico integral.
