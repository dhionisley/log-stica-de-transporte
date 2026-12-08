# Tasks: Optimization Engine Multi-Mode Solver, Stability & Reproducibility (M10.2)

- [x] 1. Criar `optimization-engine.port.ts` e implementar `OrHeuristicOptimizationSolver` no domínio puro (`apps/api/src/modules/planning/domain/`) suportando `BATCH`, `INCREMENTAL`, `REPLANNING`, `CONTINGENCY` (`MULTI_VEHICLE_RESCUE`), capacidade por segmento, hard constraints, `INFEASIBLE_WITHOUT_OVERRIDE`, penalidade de estabilidade, impacto/explicabilidade e reprodutibilidade determinística.
- [x] 2. Estender `OptimizationRecommendation` e `PostgresPlanningRepository` de forma retrocompatível para persistir `optimization_run_id`, `policy_version`, `data_quality` e `confidence`.
- [x] 3. Implementar `OptimizationEngineService` e `OptimizationRunController` (`POST /optimization/runs`, `GET /optimization/runs/:runId`, `POST /optimization/runs/:runId/reproduce`), registrando no `PlanningModule`.
- [x] 4. Materializar o contrato e solver determinístico Python no boundary `services/optimization/solver.py` e atualizar `services/optimization/README.md`.
- [x] 5. Implementar testes unitários completos (`optimization-engine.spec.ts`) e testes de integração PostgreSQL com RLS real (`optimization-engine.integration-spec.ts`).
- [x] 6. Validar localmente (`tsc --noEmit`, `lint:api`, `build:api`, `test:api`, `lint:web`, `build:web`, `openspec validate --strict`), commitar M10.1 + M10.2, verificar CI remoto 100% verde (25/25 suítes com RLS real) e arquivar M10.1 + M10.2 fechando o Milestone M10.
