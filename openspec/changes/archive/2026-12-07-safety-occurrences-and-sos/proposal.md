# Proposal: Safety Occurrences & Emergency SOS (M9.1)

## Why

Incidentes operacionais (avarias, atrasos severos, conflitos, desvios) e emergências de segurança (botão de pânico SOS acionado por motorista ou passageiro) exigem persistência durável append-only, prioridade máxima de resposta, snapshot imediato dos passageiros a bordo no instante do SOS, notificação imediata do motorista quando um passageiro aciona SOS dentro do veículo e fechamento formal auditado somente após resolução registrada.

## What Changes

- **Schema `safety` (Migration `0021`)**:
  - `safety.occurrences` (`OPEN` → `IN_ANALYSIS` → `RESOLVED` → `CLOSED`), `safety.occurrence_evidence` e `safety.occurrence_actions` (append-only).
  - `safety.emergencies` (`ACTIVE` → `HANDLING` → `RESOLVED` → `CLOSED`, prioridade `CRITICAL`, idempotência por `UNIQUE (tenant_id, client_event_id)` para retries offline/rede instável), `safety.emergency_passenger_snapshot` (preserva passageiros a bordo na ativação) e `safety.emergency_actions` (append-only).
  - RLS + `FORCE ROW LEVEL SECURITY` e seed RBAC (`safety:read`, `safety:occurrence:write`, `safety:sos:trigger`, `safety:sos:respond`).
- **Módulo `apps/api/src/modules/safety`**:
  - Ciclo completo de ocorrências (`/occurrences`, `/:id/acknowledge`, `/:id/resolve`, `/:id/close`) podendo permanecer abertas mesmo após encerramento da viagem.
  - Acionamento de SOS idempotente (`POST /emergencies/sos`) que retorna rapidamente após persistência durável, captura snapshot dos passageiros a bordo (`ONBOARD`/`WAITING_DROPOFF`) quando vinculado a uma `Trip`, gera notificação prioritária para central e — quando acionado por `PASSENGER` em viagem ativa — gera notificação imediata direcionada ao motorista atribuído (`driverNotified: true`, `notifiedDriverId`).
  - Resposta a emergências (`acknowledge`, `resolve`, `close`) bloqueando fechamento sem resolução registrada (`EMERGENCY_RESOLUTION_REQUIRED`) e preservando evidências/ações imutáveis.

## Impact

- Entrega o primeiro incremento do **Milestone M9** (Safety, Occurrences, Emergency/SOS & Breakdown Contingency).
