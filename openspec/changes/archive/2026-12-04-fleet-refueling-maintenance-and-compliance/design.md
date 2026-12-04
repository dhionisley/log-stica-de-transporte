# Design: Fleet Refueling, Maintenance & Document Compliance (M8.2)

- **Migration `0020_fleet_refueling_maintenance_compliance.sql`**: cria `fleet.refuelings`, `fleet.maintenance_plans`, `fleet.maintenance_events` e `fleet.document_alert_policies` com RLS obrigatório e colunas numéricas exatas (`numeric(12,3)` e `numeric(19,4)`).
- **Domínio Puro (`domain/fleet-cost-and-compliance.policy.ts`)**:
  - `classifyDocumentExpiry(expiresAt, now, daysBeforeThresholds)` -> `'VALID' | 'EXPIRING' | 'EXPIRED'`.
  - `evaluateOdometerAnomaly(currentOdometerKm, reportedOdometerKm)` -> `boolean`.
  - `aggregateFleetCosts(refuelings, maintenances)` -> retorna strings decimais com 2/4 casas sem erro de ponto flutuante (usando inteiros em unidades de 10^-4 / `BigInt`).
- **Serviço (`FleetLifecycleService`) + Controller (`FleetLifecycleController`)** adicionados em `FleetOperationsModule` mantendo total isolamento de responsabilidades com M8.1.
