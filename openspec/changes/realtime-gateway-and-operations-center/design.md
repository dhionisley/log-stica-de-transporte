# Design: Realtime Gateway & Operations Center (M6.2)

## Componentes

1. **Migration `0017_ops_alerts_and_retention.sql`**:
   - `tracking.operational_alerts`: conforme Seção 33 do `data-model-plataforma-transporte.md`, com `alert_type`, `severity`, `status` (`OPEN`, `ACKNOWLEDGED`, `RESOLVED`), `detected_at`, `acknowledged_at`, `acknowledged_by`, `resolved_at`, `resolved_by`, `resolution_note`, `detector_version`, `evidence jsonb`, `version bigint`, RLS + FORCE RLS.
   - `tracking.retention_policies`: `(tenant_id PK, position_retention_days integer CHECK >= 1, last_purged_at timestamptz, updated_at timestamptz)` com RLS + FORCE RLS.
2. **Domínio (`apps/api/src/modules/operations-center/domain/`)**:
   - `OperationalAlert`: máquina de estados pura `OPEN -> ACKNOWLEDGED -> RESOLVED` (ou `OPEN -> RESOLVED` direto com nota de resolução).
   - `RealtimeChannelParser`: valida sintaxe dos canais oficiais (`operations.overview`, `trip.{uuid}`, `vehicle.{uuid}`, `user.self`, `emergency.{uuid}`) e gera envelope padronizado (`type`, `event_id`, `occurred_at`, `resource`, `data`).
3. **Aplicação (`OperationsCenterService` + `RealtimeGatewayService`)**:
   - Read models SQL tenant-scoped (`set_config('app.tenant_id', $1, true)`) agregando viagens ativas, veículos com `current_positions`, e alertas abertos.
   - Autorizador realtime verificando vínculo real no banco para passageiros (`transport.trip_passengers` + `transport.vehicle_assignments`).
   - Expurgo LGPD de `tracking.position_events` respeitando a política configurada do tenant e registrando auditoria.
