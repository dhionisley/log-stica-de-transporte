# Proposal: Optimization Engine Multi-Mode Solver, Stability & Reproducibility (M10.2 — Fechamento M10)

## Contexto e Motivação
Com as políticas versionadas, matriz de tempos/distâncias e rastreabilidade de execuções prontas em M10.1 (`0023`), este incremento fecha o **Milestone M10 — Optimization Engine** entregando o motor de otimização completo previsto em `optimization-plataforma-transporte.md` e no gate do `implementation-plan-plataforma-transporte.md`.

## Escopo (M10.2)
1. **Porta `IOptimizationEnginePort` e Solver Combinatório/OR Multi-Modo (`OrHeuristicOptimizationSolver`)** no domínio puro:
   - Suporte aos 4 modos oficiais: `BATCH`, `INCREMENTAL`, `REPLANNING` e `CONTINGENCY` (incluindo `MULTI_VEHICLE_RESCUE` quando 1 único veículo não comporta a demanda).
   - **Hard constraints inegociáveis (OPT-02)**: elegibilidade motorista/veículo (`EligibilityService`), disponibilidade operacional (veículos bloqueados/manutenção nunca recebem alocação), capacidade **por segmento** (OPT-03 — reutilização de assentos liberados em paradas intermediárias), precedência pickup antes de dropoff e conflito temporal de recursos.
   - **Inviabilidade explícita (OPT-10)**: retorna `INFEASIBLE` (`NO_FEASIBLE_PLAN`) ou `INFEASIBLE_WITHOUT_OVERRIDE` (quando o único impeditivo é conflito de agenda passível de override humano) listando exatamente as restrições violadas — jamais retorna plano inválido.
   - **Função objetivo ponderada + Penalidade de estabilidade (OPT-04)**: pontua alternativas usando os pesos da `OptimizationPolicy` ativa e penaliza mudanças proporcionalmente ao status da viagem (`PLANNED` < `CONFIRMED` < `DISPATCHED` < `IN_PROGRESS`), preservando o plano atual em `REPLANNING` quando o ganho operacional não supera o custo de disrupção.
   - **Impacto antes/depois/delta + Explicabilidade legível (OPT-05) + Data quality + Time budget (`maxRuntimeMs`) + Reprodutibilidade determinística por `(snapshotHash, policyVersion, seed)` (OPT-07)**.
2. **Boundary Python Operations Research (`services/optimization/`)**:
   - Implementação do serviço/solver Python determinístico (`services/optimization/solver.py` + `services/optimization/README.md`) seguindo o mesmo contrato JSON versionado de entrada/saída (`PlanningSnapshot` → `OptimizationRunResult`), sem mutar `Trip` diretamente.
3. **Orquestração e Endpoints REST (`OptimizationEngineService` + `OptimizationRunController`)**:
   - `POST /optimization/runs`: captura `PlanningSnapshot` imutável, carrega `OptimizationPolicy` ativa (ou default), calcula/reutiliza `TravelTimeMatrix`, executa o solver, persiste `OptimizationRun` e `OptimizationRecommendation`s (vinculadas ao `optimization_run_id`, `policy_version`, `data_quality` e `confidence`) sem mutar `Trip` (OPT-01).
   - `GET /optimization/runs/:runId` e `POST /optimization/runs/:runId/reproduce`: reproduz uma execução anterior a partir do mesmo `PlanningSnapshot`, `policyVersion` e `seed`, comprovando determinismo.
   - Aprovação continua delegada ao fluxo `approveAndApplyRecommendation` do `PlanningManagementService`, que revalida versão da viagem (`STALE`) e invariantes de domínio (OPT-06).
4. **Bateria completa de testes**:
   - Testes unitários cobrindo todos os cenários críticos da Seção 35 de `optimization-plataforma-transporte.md` (1 veículo suficiente, capacidade insuficiente, capacidade liberada por segmento, motorista inelegível, veículo bloqueado, breakdown + resgate multi-veículo, conflito de agenda `INFEASIBLE_WITHOUT_OVERRIDE`, penalidade de estabilidade em `REPLANNING`, reprodutibilidade determinística).
   - Testes de integração PostgreSQL com RLS real (`optimization-engine.integration-spec.ts`) validando run end-to-end, reprodutibilidade, aprovação human-in-the-loop com proteção `STALE` e isolamento multitenant.

## Fora de Escopo
- Instalação de solvers proprietários externos (Gurobi/CPLEX) ou containers Python adicionais no CI nesta etapa (o contrato Python fica versionado e testável em `services/optimization/`, e o backend executa o `OrHeuristicOptimizationSolver` determinístico em processo com o mesmo contrato de porta).
- Calibração por ML (Open Decision da Seção 37).

## Documentos Arquiteturais Afetados
- `optimization-plataforma-transporte.md` (Seções 1–36, decisões OPT-01 a OPT-10).
- `implementation-plan-plataforma-transporte.md` (Seção 15 — Milestone M10).
- Confirmado: zero desvios silenciosos da arquitetura aprovada.
