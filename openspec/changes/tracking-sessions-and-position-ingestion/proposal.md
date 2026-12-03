# Proposal: Tracking Sessions & Position Ingestion (M6.1)

## Why

O rastreamento contínuo de veículos, motoristas e funcionários em operação precisa conciliar observabilidade operacional em tempo real com conformidade estrita à LGPD e privacidade. Rastreamento fora de contexto operacional ativo é ilegal/proibido, a ingestão de telemetria GPS de alta frequência não pode congestionar o barramento de eventos de negócio (Transactional Outbox), e passageiros nunca podem consultar a localização de veículos que não pertencem à sua própria viagem ativa.

## What Changes

- **Schema `tracking` (Migration `0016`)**:
  - `tracking.operational_tracking_sessions`: controle de sessões autorizadas de rastreamento ligadas a `TRIP` ou `WORK_SERVICE` (`ACTIVE` → `CLOSED`), com `authorization_reason` e isolamento por RLS obrigatório.
  - `tracking.position_events`: log append-only de posições com PostGIS `geography(Point, 4326)`, `accuracy_m`, `speed_mps`, `heading_deg`, `recorded_at_device`, `received_at_server`, deduplicação idempotente por `(tenant_id, position_id)` e RLS.
  - `tracking.current_positions`: projeção materializada da última posição corrente por `(tenant_id, subject_type, subject_id)` atualizada via upsert na ingestão, sem inundar `integration.outbox_events`.
  - Seed RBAC: `tracking:read`, `tracking:ingest`, `tracking:session:manage`, `tracking:passenger:read`.
- **Módulo `apps/api/src/modules/tracking`**:
  - Abertura/fechamento de sessão de rastreamento validando que o contexto operacional (`Trip` em `CONFIRMED`/`IN_PROGRESS` ou `WorkService` em `ACCEPTED`/`READY_TO_START`/`ACTIVE`) está efetivamente ativo.
  - Ingestão em lote (`POST /tracking/positions`) que valida sessão `ACTIVE` (retornando `TRACKING_CONTEXT_NOT_ACTIVE` se encerrada ou inexistente), deduplica por `position_id`, grava em `tracking.position_events` e faz upsert em `tracking.current_positions` sem gerar eventos de GPS bruto no Outbox.
  - Consulta de trajetória (`GET /tracking/sessions/:id/trajectory`) e posição corrente.
  - **Gate de visibilidade do passageiro** (`GET /tracking/passenger/current-vehicle`): verifica vínculo ativo do `employeeId` na `Trip` e bloqueia visualização de qualquer veículo não associado à viagem do passageiro (HTTP 403 `PASSENGER_VEHICLE_VISIBILITY_DENIED`).

## Impact

- Entrega o primeiro incremento do **Milestone M6** (Tracking + Realtime + Operations Center).
- Estabelece a fundação de telemetria e privacidade LGPD para o CCO e Realtime Gateway em M6.2.
