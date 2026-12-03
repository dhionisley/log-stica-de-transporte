# Proposal: Fleet Weekly Inspections & Vehicle Handover (M8.1)

## Why

A segurança operacional da frota exige inspeções periódicas semanais estruturadas e registros formais de troca de turno/motorista (*vehicle handover*). Uma falha crítica em inspeção (ex.: freios, pneus ou direção comprometidos) precisa bloquear imediatamente o veículo (`OUT_OF_SERVICE`) e sinalizar viagens futuras impactadas, enquanto uma divergência entre o registro do motorista de saída (`OUTGOING`) e o motorista de entrada (`INCOMING`) no *handover* deve ser detectada automaticamente sem apagar nenhum dos registros originais nem paralisar indevidamente a operação.

## What Changes

- **Schema `fleet` (Migration `0019`)**:
  - `fleet.vehicle_inspections` (`UNIQUE (tenant_id, vehicle_id, inspection_week)`), `fleet.inspection_items` (itens com `result`: `OK`/`ISSUE`/`CRITICAL_FAILURE`, `severity`: `NONE`/`NON_CRITICAL`/`CRITICAL`) e `fleet.inspection_evidence` (referências a evidências).
  - `fleet.vehicle_handovers` (`OPEN` → `OUTGOING_RECORDED` → `BOTH_RECORDED` → `COMPLETED` / `COMPLETED_WITH_DIVERGENCE`), `fleet.handover_records` (`OUTGOING`/`INCOMING` imutáveis com odômetro, nível de combustível e avarias JSONB) e `fleet.handover_divergences` (append-only).
  - RLS + `FORCE ROW LEVEL SECURITY` e FKs compostas tenant-aware em todas as tabelas + seed RBAC (`fleet_ops:read`, `fleet_ops:inspect`, `fleet_ops:handover`, `fleet_ops:review`).
- **Módulo `apps/api/src/modules/fleet-operations`**:
  - **Inspeção Semanal**: submissão por semana ISO (`YYYY-Www`), classificação automática em `VALID`, `VALID_WITH_FINDINGS` ou `FAILED_CRITICAL`, atualização segura do `odometer_km` do veículo (sem regressão), bloqueio automático do veículo (`operational_status = 'OUT_OF_SERVICE'`) em `FAILED_CRITICAL`, detecção de viagens futuras atribuídas ao veículo gerando alerta de replanejamento (`VehicleBlocked` + `FutureTripsImpacted`), e revisão administrativa (`POST /inspections/:id/review`).
  - **Vehicle Handover**: abertura de handover (`POST /vehicles/:id/handovers`), registro imutável do motorista de saída (`POST /handovers/:id/outgoing-record`) e de entrada (`POST /handovers/:id/incoming-record`), comparação automática de odômetro, nível de combustível e avarias gerando `fleet.handover_divergences` sem apagar os registros originais e sem bloquear automaticamente o veículo.

## Impact

- Entrega o primeiro incremento do **Milestone M8** (Fleet Operations), aderente aos documentos `data-model-plataforma-transporte.md` (Seções 24 e 25), `state-machines-plataforma-transporte.md` (Seções 14 e 15) e `api-contracts-plataforma-transporte.md` (Seções 30 e 31).
