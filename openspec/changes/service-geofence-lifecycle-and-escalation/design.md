# Design: Service Geofence Lifecycle & Escalation (M7.1)

## Arquitetura

Expande o módulo `apps/api/src/modules/work-services` sem quebrar a retrocompatibilidade com M3.1 (`OFFERED -> ACCEPTED -> WITHDRAWAL_REQUESTED -> CANCELLED`):

1. **Migration `0018_service_geofence_events_and_execution.sql`**:
   - Atualiza `chk_service_work_services_status` para aceitar `'OFFERED', 'ACCEPTED', 'READY_TO_START', 'ACTIVE', 'REFUSED', 'EXPIRED', 'WITHDRAWAL_REQUESTED', 'CANCELLED', 'COMPLETED'`.
   - Adiciona em `service.work_services`: `geofence_state text NOT NULL DEFAULT 'UNKNOWN'`, `actual_start_at timestamptz`, `actual_end_at timestamptz`.
   - Cria `service.service_attendance`, `service.geofence_events` (PostGIS `geography(Point, 4326)`) e `service.geofence_escalation_policies` (por `client_company_id`), todas com RLS + FORCE RLS.
2. **Contenção Geográfica**:
   - Utiliza PostGIS (`ST_Covers(geofence::geometry, ST_SetSRID(ST_MakePoint($lng, $lat), 4326))`) na consulta do `ServiceLocation` + utilitário puro `isPointInPolygon` no domínio para testes unitários determinísticos sem banco.
3. **Política de Janela e Escalonamento**:
   - Início permitido a partir de `startsAt - 15 minutos` (configurável, padrão `DEFAULT_EARLY_START_WINDOW_MINUTES = 15`), bloqueando inícios mais precoces com `EARLY_START_NOT_ALLOWED`.
   - Término regular exige estar dentro da geofence e `effectiveAt >= endsAt` (ou exceção administrativa auditada com `adminExceptionReason`).
   - Escalonamento em `EXIT`: consulta `service.geofence_escalation_policies` da `client_company_id` (ou padrão 5 min notificação / 15 min escalonamento), calcula `escalationLevel` (`NONE` / `NOTIFY_SUPERVISOR` / `ESCALATE_CLIENT`) com invariante permanente `blameAssigned: false` (proibição de culpa automática).
