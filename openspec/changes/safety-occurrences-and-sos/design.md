# Design: Safety Occurrences & Emergency SOS (M9.1)

- **Migration `0021_safety_occurrences_and_sos.sql`**: cria schema `safety` com `occurrences`, `occurrence_evidence`, `occurrence_actions`, `emergencies` (`UNIQUE (tenant_id, client_event_id)`), `emergency_passenger_snapshot`, `emergency_actions`, todas com PostGIS opcional `geography(Point, 4326)`, RLS + FORCE RLS e seed RBAC.
- **Domínio Puro (`apps/api/src/modules/safety/domain/`)**:
  - `Occurrence`: `OPEN -> IN_ANALYSIS -> RESOLVED -> CLOSED`.
  - `EmergencySos`: `ACTIVE -> HANDLING -> RESOLVED -> CLOSED` (bloqueia `close()` se `status !== 'RESOLVED'`).
- **Aplicação (`SafetyManagementService`)**:
  - Em `triggerSos`: verifica primeiro se `clientEventId` já existe para o tenant (retorno idempotente imediato). Se novo, captura passageiros `ONBOARD`/`WAITING_DROPOFF` e motorista ativo da `Trip`, persiste emergência + snapshot + ação `ACTIVATED` + evento prioritário `EmergencySosActivated` (incluindo `notifyDriverId` quando `initiatorType === 'PASSENGER'`) na mesma transação atômica.
