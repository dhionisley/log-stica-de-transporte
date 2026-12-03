# Proposal: Mobile Offline Sync Protocol (M5.2)

## Why

Motoristas e passageiros operam frequentemente em zonas de sombra de conectividade (estradas rurais, subsolos, garagens e instalações industriais). Sem um protocolo determinístico de empacotamento operacional (`OperationPackage`) e sincronização idempotente de comandos offline (`POST /mobile/sync`), ações críticas de embarque, desembarque, espera/no-show e cancelamento ficam sujeitas a perda de dados, duplicação em retries ou sobrescrita destrutiva (*last-write-wins*).

## What Changes

- **Schema `integration` (Migration `0015`)**: criar tabelas `integration.mobile_devices` e `integration.mobile_commands` com isolamento multitenant por RLS obrigatório, `UNIQUE (tenant_id, client_event_id)` para deduplicação determinística de retries e seed das permissões RBAC `mobile_sync:read` e `mobile_sync:write`.
- **Operation Package Minimizado**:
  - `GET /driver/me/active-operation`: retorna apenas a viagem atribuída ao motorista, paradas, passageiros necessários daquela operação, estados correntes de embarque/desembarque, snapshots de política operacional (`tolerance_seconds = 300`, `cutoff_snapshot_seconds = 1800`) e `sync_cursor`.
  - `GET /passenger/me/current-operation`: retorna exclusivamente a operação do próprio passageiro (sem listar outros passageiros ou a frota).
- **Protocolo de Sincronização (`POST /mobile/sync`)**:
  - Recebe lotes ordenados de `LocalCommand` (`client_event_id`, `command_type`, `aggregate_type`, `aggregate_id`, `known_version`, `device_recorded_at`, `payload`).
  - Garante idempotência por `(tenant_id, client_event_id)`: replay retorna `ALREADY_APPLIED` com o resultado salvo sem duplicar efeitos.
  - Preserva ambos os timestamps (`device_recorded_at` e `server_received_at`) e sinaliza anomalias de relógio (`CLOCK_ANOMALY`) sem descartar silenciosamente.
  - Executa reconciliação semântica (sem *last-write-wins*) delegando regras ao `BoardingManagementService`, classificando resultados por item em `APPLIED`, `ALREADY_APPLIED`, `ACCEPTED_LATE`, `CONFLICT` ou `REJECTED` sem derrubar o lote inteiro.
  - Suporta sinalização de `FULL_RESYNC_REQUIRED` quando o cursor é inválido ou expirado.

## Impact

- Fecha integralmente o **Milestone M5** (Boarding + Dropoff + No-Show + Offline Sync).
- Adiciona o módulo `apps/api/src/modules/mobile-sync`, mantendo total aderência aos documentos `offline-sync-plataforma-transporte.md`, `api-contracts-plataforma-transporte.md` e `data-model-plataforma-transporte.md`.
