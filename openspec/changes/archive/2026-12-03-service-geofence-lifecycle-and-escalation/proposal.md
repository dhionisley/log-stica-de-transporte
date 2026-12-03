# Proposal: Service Geofence Lifecycle & Escalation (M7.1)

## Why

A execução em campo de um `WorkService` precisa garantir que o início e o encerramento do turno ocorram sob validação geográfica (geofence do `ServiceLocation`) e temporal (janela horária permitida), bloqueando inícios precoces indevidos ou fora do local. Durante o serviço ativo (`ACTIVE`), uma saída temporária de geofence nunca deve cancelar ou alterar automaticamente o status principal nem atribuir culpa automaticamente ao funcionário — deve atualizar o subestado de geofence (`INSIDE_GEOFENCE` / `OUTSIDE_GEOFENCE`), registrar eventos append-only, aplicar políticas de escalonamento configuráveis pela empresa cliente e vincular evidências objetivas de atraso de transporte quando aplicável.

## What Changes

- **Schema `service` (Migration `0018`)**:
  - Expandir `service.work_services` com `geofence_state` (`UNKNOWN`, `INSIDE_GEOFENCE`, `OUTSIDE_GEOFENCE`), `actual_start_at`, `actual_end_at` e suporte aos status `READY_TO_START` e `ACTIVE` na constraint CHECK.
  - Criar `service.service_attendance`: registro operacional corrente de presença/execução (`started_at_device`, `started_at_server`, `completed_at_device`, `completed_at_server`, `start_location`, `completion_location`, `transport_delay_evidence_trip_id`, `admin_exception_reason`) com `UNIQUE (tenant_id, work_service_id)` e RLS obrigatório.
  - Criar `service.geofence_events`: log append-only (`ENTER`, `EXIT`, `RETURN`, `START_VALIDATED`, `COMPLETE_VALIDATED`) com PostGIS `geography(Point, 4326)`, `recorded_at_device`, `received_at_server`, `accuracy_m`, `transport_delay_evidence_trip_id`, `escalation_level`, `metadata jsonb` e RLS.
  - Criar `service.geofence_escalation_policies`: política configurável por empresa cliente (`notify_after_seconds`, `escalate_after_seconds`, `notify_supervisor`, `notify_client_company`, `auto_blame_prohibited = true`) com RLS.
  - Seed RBAC: `work_services:execute`, `work_services:geofence:admin`.
- **Expansão do módulo `apps/api/src/modules/work-services`**:
  - Transição `ACCEPTED` → `READY_TO_START` → `ACTIVE` → `COMPLETED`.
  - **Guards de início**: employee correto, status `ACCEPTED`/`READY_TO_START`, ponto dentro da geofence do `ServiceLocation` (`ST_Covers` / polígono de domínio), janela horária permitida (bloqueia início precoce indevido com `EARLY_START_NOT_ALLOWED` e fora da geofence com `OUTSIDE_SERVICE_GEOFENCE`).
  - **Guards de término**: dentro da geofence e horário final respeitado (ou exceção administrativa auditada).
  - **Eventos de geofence durante `ACTIVE` (`EXIT` / `RETURN`)**: preserva status principal `ACTIVE`, alterna `geofence_state` entre `OUTSIDE_GEOFENCE` e `INSIDE_GEOFENCE`, avalia escalonamento configurável sem atribuição automática de culpa (`blameAssigned: false`), suporta reconciliação semântica offline (preservando `deviceRecordedAt` e `serverReceivedAt`) e vínculo opcional a `transport_delay_evidence_trip_id`.

## Impact

- Fecha integralmente o **Milestone M7** (Service Execution + Geofence + Escalation).
- Mantém 100% de aderência às máquinas de estado oficiais em `state-machines-plataforma-transporte.md` (Seção 3) e `data-model-plataforma-transporte.md` (Seção 11).
