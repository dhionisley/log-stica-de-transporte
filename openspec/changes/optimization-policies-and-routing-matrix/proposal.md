# Proposal: Optimization Policies, Travel-Time Matrix & Run Provenance (M10.1)

## Contexto e Motivação
O Milestone M4 estabeleceu a fundação de planejamento (`PlanningSnapshot`, `RoutePlan`, `OptimizationRecommendation` e `DeterministicOptimizerAdapter`). Para entregar o **Milestone M10 — Optimization Engine** conforme `optimization-plataforma-transporte.md`, é necessário primeiro materializar a camada de governança, matriz de tempos/distâncias desacoplada de map providers (OPT-08) e rastreabilidade completa das execuções de otimização (OPT-07).

## Escopo (M10.1)
1. **Migration `0023_optimization_policies_and_runs.sql`** no schema `transport` com RLS estrito (`ENABLE` + `FORCE ROW LEVEL SECURITY`) e FKs compostas tenant-aware:
   - `transport.optimization_policies`: políticas versionadas de função objetivo, prioridades lexicográficas, penalidades crescentes de estabilidade por status da viagem (`PLANNED` < `CONFIRMED` < `DISPATCHED` < `IN_PROGRESS`) e `default_time_budget_ms`.
   - `transport.travel_time_matrices`: cache auditável de matrizes origem × destino (`origin_dest_hash`, `provider`, `traffic_context`, `entries jsonb`, `generated_at`, `expires_at`) com avaliação de freshness/staleness para `data_quality`.
   - `transport.optimization_runs`: registro imutável/reproduzível de cada run (`planning_snapshot_id`, `policy_id`, `policy_version`, `mode`, `algorithm_name`, `algorithm_version`, `seed`, `travel_time_matrix_id`, `max_runtime_ms`, `solve_duration_ms`, `status`, `infeasibility_reasons`, `data_quality`, `summary`).
   - Evolução não-destrutiva de `transport.optimization_recommendations` adicionando colunas opcionais `optimization_run_id`, `policy_version`, `data_quality` e `confidence`.
   - Seed RBAC (`optimization:policy:manage`, `optimization:run`).
2. **Domínio Puro e Ports/Adapters** no módulo `planning`:
   - `IRoutingProviderPort` + `HaversineRoutingProviderAdapter` (adaptador geodésico determinístico independente de map provider externo — OPT-08).
   - Entidades de domínio `OptimizationPolicy`, `TravelTimeMatrix` e `OptimizationRun`.
   - Repositório PostgreSQL `PostgresOptimizationRepository` e serviço `OptimizationGovernanceService` com Outbox + `audit.audit_records` na mesma transação.
   - Endpoints REST em `OptimizationPolicyController` (`/optimization/policies`, `/optimization/policies/active`, `/optimization/travel-matrices`).

## Fora de Escopo (Fica para M10.2)
- Solver combinatório multi-modo (`BATCH`/`INCREMENTAL`/`REPLANNING`/`CONTINGENCY`), resgate multi-veículo, penalidade de disrupção no replanejamento, endpoint `POST /optimization/runs` / `reproduce` e adaptador HTTP para `services/optimization` (Python) ficam no incremento **M10.2**.
- Integração com APIs pagas de mapas (Google/Mapbox/HERE).

## Documentos Arquiteturais Afetados
- `optimization-plataforma-transporte.md` (Seções 6, 7, 8, 13, 14, 17, 18, 22, 28, 29, OPT-07, OPT-08).
- `data-model-plataforma-transporte.md` (Seção 31 — `transport` schema).
- Confirmado: nenhuma alteração silenciosa na arquitetura aprovada; preservação total do modular monolith e do princípio human-in-the-loop.
