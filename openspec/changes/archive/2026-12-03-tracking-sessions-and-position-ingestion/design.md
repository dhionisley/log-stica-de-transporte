# Design: Tracking Sessions & Position Ingestion (M6.1)

## Arquitetura de Telemetria Dedicada

Seguindo `data-model-plataforma-transporte.md` (Seção 32) e `api-contracts-plataforma-transporte.md` (Seções 26 e 27):

- **Separação de Canal**: posições GPS brutas **não** trafegam pelo `integration.outbox_events`, evitando saturação do barramento de eventos de domínio. Apenas lifecycle de sessão (`TrackingSessionOpened`, `TrackingSessionClosed`) gera auditoria/evento de domínio.
- **Schema `tracking` (`0016_tracking_sessions_and_positions.sql`)**:
  - `tracking.operational_tracking_sessions`: `(id, tenant_id, subject_type, subject_id, context_type, context_id, vehicle_id, started_at, ended_at, authorization_reason, status)` com RLS obrigatório.
  - `tracking.position_events`: `(id, tenant_id, session_id, position_id, subject_type, subject_id, trip_id, work_service_id, vehicle_id, recorded_at_device, received_at_server, point geography(Point,4326), accuracy_m, speed_mps, heading_deg, operational_context, device_id, metadata)` com `UNIQUE (tenant_id, position_id)` e RLS.
  - `tracking.current_positions`: `(tenant_id, subject_type, subject_id)` como PK composta, guardando última posição (`point`, `recorded_at_device`, `received_at_server`, `speed_mps`, `heading_deg`, `accuracy_m`, `trip_id`, `vehicle_id`, `source`), atualizada somente quando `EXCLUDED.recorded_at_device >= tracking.current_positions.recorded_at_device`.
- **Gate de Visibilidade do Passageiro**:
  - Valida no banco que o `employeeId` possui registro ativo em `transport.trip_passengers` (`status NOT IN ('CANCELLED', 'NO_SHOW', 'DROPPED_OFF')`) em uma `Trip` (`CONFIRMED` ou `IN_PROGRESS`) cujo `transport.vehicle_assignments` ativo corresponde ao veículo consultado.
  - Qualquer tentativa de consultar `vehicleId` arbitrário sem vínculo ativo falha com `PASSENGER_VEHICLE_VISIBILITY_DENIED` (HTTP 403).
