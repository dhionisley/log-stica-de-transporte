# Proposal

## Why

O núcleo de viagens do Incremento M4.1 já protege invariantes de elegibilidade, capacidade por segmento e conflito temporal, mas o planejamento operacional ainda depende de montagem manual sem histórico de rotas, sem captura de snapshots reproduzíveis e sem governança de recomendações de otimização.
O Incremento M4.2 fecha o Milestone M4 instituindo planos de rota históricos (`route_plans`), snapshots imutáveis de planejamento (`planning_snapshots`), porta desacoplada de otimização (`OptimizerPort`) com planejador determinístico inicial e o ciclo de vida completo de recomendações com aprovação humana obrigatória (`human-in-the-loop`).

## What Changes

- Criação das tabelas `transport.route_plans` (PostGIS `geometry(LineString, 4326)` + índice GIST), `transport.planning_snapshots`, `transport.optimization_recommendations` e `transport.recommendation_applications`, além de vínculo opcional `route_plan_id` em `transport.trips`, todas com RLS via `app.tenant_id` e FKs compostas tenant-aware.
- Modelagem do histórico imutável de planos de rota (`RoutePlan`) preservando rotas anteriores (`SUPERSEDED`) ao gerar uma nova rota ativa (`ACTIVE`).
- Definição da porta de domínio `OptimizerPort` e implementação do planejador determinístico inicial (`DeterministicOptimizerAdapter`) que recebe `PlanningSnapshot` com hash SHA-256 e gera recomendações ranqueadas com `impact` e `proposal` sem jamais alterar uma `Trip` diretamente.
- Modelagem do agregado `OptimizationRecommendation` seguindo a máquina de estados oficial (`GENERATED`, `UNDER_REVIEW`, `APPROVED`, `REJECTED`, `EXPIRED`, `STALE`, `APPLIED`, `FAILED_APPLICATION`).
- Workflow `human-in-the-loop`: aprovação explícita dispara comando de domínio que revalida o estado atual (ex.: versão esperada da viagem / janela de validade `valid_until` / guards de elegibilidade e capacidade) antes de aplicar a mudança operacional e gravar `RecommendationApplication`.
- Consulta de timeline consolidada da viagem (`GET /trips/:id/timeline`) e endpoints REST de planejamento e recomendações validados com Zod.
- Publicação atômica de eventos no Transactional Outbox e auditoria append-only em `audit.audit_records`.

## Out of Scope

- Motor avançado de pesquisa operacional em Python/OR-Tools e políticas de objetivos multi-critério (escopo do Milestone M10).
- Integração com APIs externas de roteirização (Google/OSRM/Mapbox — entrarão atrás de `RoutingProviderPort` em fases futuras).

## Architectural Alignment

- Alinhado às seções 17 e 31 de `data-model-plataforma-transporte.md`, seção 18 de `state-machines-plataforma-transporte.md` e seções 1, 2 e 3 de `optimization-plataforma-transporte.md`.
- Preserva rigorosamente a regra central: o otimizador recomenda e o humano aprova mudanças operacionais materiais.

## Capabilities

### New Capabilities
- `transport/planning-and-recommendations`: Planos de rota históricos, snapshots imutáveis de planejamento, OptimizerPort determinístico e ciclo de vida human-in-the-loop de recomendações de otimização.

### Modified Capabilities
<!-- Nenhuma especificação anterior sofre alteração de comportamento contratual -->

## Impact

- Banco de Dados: nova migration `0013_transport_planning_and_recommendations.sql`.
- Backend (`apps/api`): novo módulo `apps/api/src/modules/planning` registrado em `AppModule`, integrando com `TripsModule`, `FleetModule`, `WorkforceModule` e `TransportRequestsModule`.
- Permissões RBAC: seed de permissões `planning:read`, `planning:run`, `planning:review` e `planning:apply`.
