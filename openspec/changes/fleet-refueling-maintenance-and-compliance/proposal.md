# Proposal: Fleet Refueling, Maintenance & Document Compliance Expiry (M8.2)

## Why

A gestão operacional da frota exige controle preciso de abastecimentos (litros, valor decimal, moeda, odômetro com detecção de anomalias), planos de manutenção preventiva/corretiva por quilometragem ou tempo, projeção consolidada de custos por veículo/período e políticas configuráveis de alertas e bloqueio automático para documentos obrigatórios vencidos de veículos e motoristas.

## What Changes

- **Schema `fleet` (Migration `0020`)**:
  - `fleet.refuelings` (`liters numeric(12,3)`, `total_amount numeric(19,4)`, `currency_code`, `odometer`, `supplier_name`, `location geography(Point,4326)`, `status`, `odometer_anomaly`).
  - `fleet.maintenance_plans` (`mileage_interval`, `time_interval_days`, `warning_thresholds jsonb`, `critical_threshold jsonb`, `status`).
  - `fleet.maintenance_events` (`event_type`: `PREVENTIVE`/`CORRECTIVE`, `scheduled_at`, `performed_at`, `odometer`, `status`, `cost_amount numeric(19,4)`, `currency_code`).
  - `fleet.document_alert_policies` (`document_scope`: `VEHICLE`/`DRIVER`, `document_type`, `days_before int[]`, `auto_block_on_expiry boolean`).
  - RLS + `FORCE ROW LEVEL SECURITY` e FKs compostas tenant-aware + seed RBAC (`fleet_ops:refuel`, `fleet_ops:maintenance`, `fleet_ops:compliance`).
- **Expansão de `apps/api/src/modules/fleet-operations`**:
  - Registro e revisão de abastecimentos (`POST /vehicles/:id/refuelings`, `GET /vehicles/:id/refuelings`, `POST /refuelings/:id/review`) com detecção de regressão de odômetro (`odometerAnomaly: true`) sem corromper o `odometer_km` oficial.
  - Planos e eventos de manutenção (`POST /vehicles/:id/maintenance-plans`, `POST /maintenance-events`, `POST /maintenance-events/:id/complete`, `GET /vehicles/:id/maintenance`) com cálculo de status de manutenção vencida/próxima por km/tempo e transição automática de `operational_status` (`IN_MAINTENANCE` ↔ `AVAILABLE`).
  - Projeção de custos de frota (`GET /vehicles/:id/cost-projection`) somando abastecimentos e manutenções com precisão decimal exata em centavos/string decimal.
  - Motor de compliance documental (`POST /fleet/compliance/evaluate-expiry`): avalia documentos de veículos (`fleet.vehicle_documents`) e motoristas (`workforce.driver_documents`) segundo `fleet.document_alert_policies`, classifica `VALID` / `EXPIRING` / `EXPIRED`, aplica auto-block em veículos com documento vencido (`OUT_OF_SERVICE`) e reporta viagens futuras impactadas para replanejamento.

## Impact

- Fecha integralmente o **Milestone M8** (Fleet Operations).
