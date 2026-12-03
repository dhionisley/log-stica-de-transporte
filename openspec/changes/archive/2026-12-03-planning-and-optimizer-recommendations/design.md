# Design

## Context

Com o Incremento M4.1 (`trip-core-and-capacity-guards`), o núcleo operacional de viagens (`Trip`), paradas, passageiros, alocações temporais e `ConfirmTrip` guards estão estabelecidos.
O Incremento M4.2 fecha o **Milestone M4 (`Planning + Trip Core`)** provendo histórico de planos de rota (`RoutePlan`), snapshots reproduzíveis (`PlanningSnapshot`), porta de otimização (`OptimizerPort`) com planejador determinístico inicial e governança `human-in-the-loop` de recomendações operacionais (`OptimizationRecommendation` + `RecommendationApplication`).

## Goals / Non-Goals

**Goals:**
- Criar tabelas `transport.route_plans`, `transport.planning_snapshots`, `transport.optimization_recommendations` e `transport.recommendation_applications` com RLS obrigatório via `app.tenant_id` e FKs compostas tenant-aware.
- Adicionar coluna `route_plan_id` em `transport.trips` referenciando o plano de rota ativo corrente.
- Modelar `RoutePlan` com geometria PostGIS `LineString` (SRID 4326) e índice GIST, preservando planos anteriores como `SUPERSEDED`.
- Definir `OptimizerPort` no domínio puro e implementar `DeterministicOptimizerAdapter` que recebe um `PlanningSnapshot` imutável (hash SHA-256) e recomenda a melhor alocação viável de motorista + veículo (ou criação de viagem a partir de solicitação confirmada), validando `EligibilityService` e capacidade física.
- Modelar `OptimizationRecommendation` com máquina de estados oficial (`GENERATED`, `UNDER_REVIEW`, `APPROVED`, `REJECTED`, `EXPIRED`, `STALE`, `APPLIED`, `FAILED_APPLICATION`).
- Garantir a regra central de domínio: **nenhuma recomendação altera `Trip` sem aprovação explícita**, e toda aplicação revalida estado atual (`expectedTripVersion`, `validUntil`, guards de domínio), marcando como `STALE` ou `FAILED_APPLICATION` sem corromper a viagem caso o estado tenha mudado.
- Expor timeline consolidada da viagem (`GET /trips/:id/timeline`) e endpoints REST de planejamento e recomendações validados via Zod.

**Non-Goals:**
- Solver Python/OR-Tools assíncrono em microserviço externo (escopo do Milestone M10; a interface `OptimizerPort` criada aqui será implementada pelo adaptador Python no M10).
- Integração com APIs comerciais de mapas/tráfego.

## Decisions

### 1. Porta `OptimizerPort` + Adaptador Determinístico Inicial
- **Decisão**: O módulo `planning` depende apenas da abstração `IOptimizerPort` (`OPTIMIZER_PORT_TOKEN`). No M4.2, a implementação registrada é `DeterministicOptimizerAdapter`, que seleciona o par `(driver, vehicle)` elegível de menor folga de capacidade (best-fit) atendendo à demanda e à compatibilidade CNH.
- **Racional**: Permite que o Milestone M10 plugue o solver OR-Tools em Python trocando apenas o adaptador sem alterar o domínio nem o workflow de aprovação humana.

### 2. Revalidação na Aplicação e Detecção de `STALE`
- **Decisão**: Toda recomendação direcionada a uma viagem armazena `expectedTripVersion` no `proposal` e opcionalmente `validUntil`. Ao ser aprovada por um humano, o serviço executa em transação:
  1. Verifica se `validUntil` expirou ou se `trip.version !== expectedTripVersion`; se sim, transiciona a recomendação para `STALE`, grava `RecommendationApplication` (`STALE`) e **não altera** a viagem.
  2. Caso contrário, executa o comando de domínio real (`assignDriver` / `assignVehicle` / `planTrip`), revalidando elegibilidade e capacidade. Se bem-sucedido, transiciona para `APPLIED` e grava `RecommendationApplication` (`SUCCEEDED`). Se falhar por invariante de domínio, grava `FAILED_APPLICATION` com o motivo.
- **Racional**: Cumpre a Seção 2 de `optimization-plataforma-transporte.md` e a Seção 18 de `state-machines-plataforma-transporte.md`.

### 3. Histórico Não-Destrutivo de `RoutePlan`
- **Decisão**: Ao gerar um novo plano de rota para uma viagem, o plano anterior é marcado como `SUPERSEDED` e o novo como `ACTIVE`, atualizando `transport.trips.route_plan_id`.
- **Racional**: Cumpre a Seção 17 de `data-model-plataforma-transporte.md` ("Uma nova rota não destrói a anterior").

## Risks / Trade-offs

- **[Risco] Aplicação duplicada de uma mesma recomendação por clique duplo**:
  → *Mitigação*: Máquina de estados de `OptimizationRecommendation` só permite transição para `APPLIED` a partir de `UNDER_REVIEW`/`APPROVED` + controle de concorrência otimista (`version`).

## Migration Plan

1. Criar migration `infrastructure/migrations/0013_transport_planning_and_recommendations.sql`.
2. Execução via `migration-runner` idempotente.
