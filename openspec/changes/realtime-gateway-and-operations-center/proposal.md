# Proposal: Realtime Gateway & Operations Center (M6.2)

## Why

O Centro de Controle Operacional (CCO) precisa consolidar em tempo real a visão de frota ativa, viagens em andamento, alertas operacionais semânticos (atraso, parada inesperada, perda de sinal, no-show, contestação de embarque) e governança de retenção/expurgo LGPD de posições históricas. Paralelamente, o protocolo realtime (`operations.overview`, `trip.{id}`, `vehicle.{id}`, `user.self`, `emergency.{id}`) precisa de um autorizador estrito no servidor para garantir que nenhum passageiro ou usuário de outro tenant subscreva canais não autorizados mesmo conhecendo UUIDs.

## What Changes

- **Schema `tracking` (Migration `0017`)**:
  - `tracking.operational_alerts`: tabela de alertas semânticos com severidade (`LOW`, `MEDIUM`, `HIGH`, `CRITICAL`), ciclo de vida (`OPEN` → `ACKNOWLEDGED` → `RESOLVED`), evidências JSONB, concorrência otimista (`version`) e RLS obrigatório.
  - `tracking.retention_policies`: políticas configuráveis de retenção de posições por tenant (`position_retention_days`, `last_purged_at`) com RLS.
  - Seed RBAC: `ops:read`, `ops:alerts:write`, `ops:realtime:subscribe`, `ops:retention:admin`.
- **Módulo `apps/api/src/modules/operations-center`**:
  - **Realtime Subscription Authorizer (`RealtimeGatewayService`)**: valida autorização de subscrição por tenant + papel + vínculo operacional para os canais `operations.overview`, `trip.{id}`, `vehicle.{id}`, `user.self` e `emergency.{id}`, bloqueando explicitamente passageiros que tentem subscrever `operations.overview` ou `vehicle.{qualquerId}` fora de sua viagem ativa; emite envelopes padronizados de evento realtime com `type`, `event_id`, `occurred_at`, `resource` e `data`.
  - **Read Models do CCO**: `GET /operations/overview`, `GET /operations/trips`, `GET /operations/vehicles`, `GET /operations/trips/:id/context`.
  - **Gestão de Alertas Semânticos**: `GET /operations/alerts`, `POST /operations/alerts`, `POST /operations/alerts/:id/acknowledge`, `POST /operations/alerts/:id/resolve` com publicação no Outbox e auditoria.
  - **Hook de Retenção/Expurgo LGPD**: `POST /operations/retention/purge-positions` para configurar política de retenção e expurgar `tracking.position_events` mais antigos que a janela do tenant.

## Impact

- Fecha integralmente o **Milestone M6** (Tracking + Realtime + Operations Center).
- Habilita monitoramento operacional centralizado e governança de privacidade em tempo real.
