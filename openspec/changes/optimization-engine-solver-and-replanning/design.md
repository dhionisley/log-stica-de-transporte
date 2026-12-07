# Design: Optimization Engine Multi-Mode Solver, Stability & Reproducibility (M10.2)

## Arquitetura e Ports/Adapters
- `IOptimizationEnginePort` em `apps/api/src/modules/planning/domain/optimization-engine.port.ts` define o contrato puro `solve(input: OptimizationSolveInput): OptimizationSolveOutput`.
- `OrHeuristicOptimizationSolver` em `apps/api/src/modules/planning/domain/or-heuristic-optimization.solver.ts` implementa:
  1. Validação de hard constraints (capacidade por segmento calculada via `SegmentCapacityCalculator`, elegibilidade via `EligibilityService.evaluatePair`, status operacional do veículo e motorista, precedência de paradas e detecção de conflitos temporais).
  2. Avaliação de alternativas elegíveis com cálculo de impacto estruturado (`before`, `after`, `delta`: `distanceMeters`, `durationSeconds`, `vehiclesUsed`, `utilizationRatio`, `disruptionCost`, `objectiveScore`).
  3. **Penalidade de Estabilidade (OPT-04)**: em modo `REPLANNING`, quando a viagem já possui veículo/motorista alocado e ainda elegível/viável, trocar o recurso incorre em `policy.weights.change * policy.getStabilityPenaltyForTripStatus(tripStatus)`. O plano atual (`KEEP_CURRENT_PLAN`) compete na mesma função objetivo, evitando churn operacional em viagens `CONFIRMED`/`IN_PROGRESS`.
  4. **Resgate Multi-Veículo (`CONTINGENCY` / `MULTI_VEHICLE_RESCUE`)**: quando nenhum veículo isolado atende a capacidade de pico por segmento, o solver constrói combinações mínimas de 2+ veículos+motoristas elegíveis para cobrir a demanda sem violar capacidade.
  5. **Classificação `INFEASIBLE_WITHOUT_OVERRIDE`**: quando existem pares elegíveis com capacidade suficiente, mas todos estão bloqueados apenas por conflito de agenda (`busyDriverIds`/`busyVehicleIds`), o solver retorna explicitamente `INFEASIBLE_WITHOUT_OVERRIDE` explicando o override administrativo necessário (Seção 5 de `optimization.md`).
  6. **Time budget e Reprodutibilidade**: aceita `maxRuntimeMs` e `seed` determinístico (PRNG linear determinístico para desempates/busca) e retorna `resultHash` SHA-256 determinístico da saída.
- `services/optimization/solver.py` espelha o contrato JSON do `IOptimizationEnginePort` para o boundary Python + Operations Research.

## Integração com Persistência, RLS e Human-in-the-Loop
- `OptimizationEngineService` grava `transport.planning_snapshots`, `transport.travel_time_matrices` (quando há coordenadas), `transport.optimization_runs` e `transport.optimization_recommendations` (vinculadas a `optimization_run_id`, `policy_version`, `data_quality` e `confidence`) em uma única transação tenant-scoped (`set_config('app.tenant_id', $1, true)`), com Outbox (`OptimizationRunCompleted`) e `audit.audit_records`.
- `PostgresPlanningRepository` é estendido de forma retrocompatível para persistir e ler `optimization_run_id`, `policy_version`, `data_quality` e `confidence` em `transport.optimization_recommendations`.
- Nenhuma execução do otimizador altera `transport.trips`, `driver_assignments` ou `vehicle_assignments` (OPT-01).
