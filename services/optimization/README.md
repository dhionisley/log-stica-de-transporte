# Optimization Service (Milestone M10)

Boundary reservado para Python + Operations Research conforme `optimization-plataforma-transporte.md`.

## Regras Arquiteturais Inegociáveis
- **OPT-01**: Recebe `PlanningSnapshot` imutável e versionado e retorna `Recommendation[]`; **nunca escreve diretamente em `Trip`**.
- **OPT-02**: Hard constraints têm precedência absoluta sobre pesos/score.
- **OPT-03**: Capacidade avaliada por segmento `[stop_i -> stop_{i+1}]`.
- **OPT-04**: Replanejamento penaliza disrupção proporcionalmente ao status da viagem.
- **OPT-07**: Execuções registram `input_hash`, `algorithm_name`, `algorithm_version`, `policy_version` e `seed` para reprodutibilidade determinística.

## Contrato CLI / JSON (`solver.py`)
```bash
python services/optimization/solver.py < snapshot.json
```
O mesmo contrato de domínio é implementado no adaptador em processo `OrHeuristicOptimizationSolver` (`apps/api/src/modules/planning/domain/or-heuristic-optimization.solver.ts`) via porta `IOptimizationEnginePort`.
