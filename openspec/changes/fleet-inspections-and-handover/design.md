# Design: Fleet Weekly Inspections & Vehicle Handover (M8.1)

## Estrutura do Módulo `apps/api/src/modules/fleet-operations`

- **Domínio Puro (`domain/`)**:
  - `VehicleInspection`: valida semana ISO (`^\d{4}-W\d{2}$`), itens não-vazios, classifica `FAILED_CRITICAL` se qualquer item tiver `result === 'CRITICAL_FAILURE'` ou `severity === 'CRITICAL'`, `VALID_WITH_FINDINGS` se houver `ISSUE`, ou `VALID` se todos `OK`; suporta `review()`.
  - `VehicleHandover` + `detectHandoverDivergences()`: compara `OUTGOING` vs `INCOMING` para:
    - `ODOMETER_MISMATCH`: odômetro de entrada menor que saída ou diferença > 5 km;
    - `FUEL_LEVEL_MISMATCH`: diferença absoluta > 10 pontos percentuais;
    - `NEW_DAMAGE_REPORTED`: avarias presentes no `INCOMING` que não existiam no `OUTGOING`.
  - Nunca apaga registros e nunca altera `operational_status` do veículo em caso de divergência.
- **Persistência (`infrastructure/postgres-fleet-operations.repository.ts`)**:
  - Usa `SELECT set_config('app.tenant_id', $1, true)` dentro de transação em todas as operações.
  - Em `FAILED_CRITICAL`, atualiza `fleet.vehicles.operational_status = 'OUT_OF_SERVICE'`, consulta `transport.vehicle_assignments` + `transport.trips` futuras (`PLANNED`, `CONFIRMED`, `IN_PROGRESS`), grava alerta em `tracking.operational_alerts` (se aplicável) e publica `VehicleBlocked` no Outbox + `audit.audit_records`.
