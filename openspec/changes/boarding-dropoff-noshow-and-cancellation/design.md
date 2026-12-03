# Design

## Context

Com o Milestone M4 concluído (`Trip`, `TripStop`, `TripPassenger`, `SegmentCapacityCalculator`, `RoutePlan`, `OptimizationRecommendation`), o Incremento M5.1 implementa as máquinas de estado de execução por passageiro: embarque (`Boarding`), desembarque (`Dropoff`), espera/no-show (`PickupWait`) e cancelamento (`PassengerCancellation`).

## Goals / Non-Goals

**Goals:**
- Criar tabelas `transport.boardings`, `transport.boarding_events`, `transport.boarding_disputes`, `transport.pickup_waits`, `transport.passenger_cancellations`, `transport.dropoffs` e `transport.dropoff_events` com RLS e FKs compostas tenant-aware.
- Implementar máquinas de estado puras no domínio conforme seções 6 a 10 de `state-machines-plataforma-transporte.md`.
- Persistir snapshots das regras de produto (`tolerance_seconds = 300`, `cutoff_snapshot_seconds = 1800`) para auditabilidade histórica.
- Publicar eventos no Transactional Outbox e auditoria append-only em `audit.audit_records`.

**Non-Goals:**
- Endpoint batch `/mobile/sync` e `OperationPackage` (Incremento M5.2).

## Decisions

### 1. Dupla Confirmação Comutativa (Qualquer Ordem)
- **Decisão**: `Boarding` e `Dropoff` aceitam tanto `driverConfirm -> passengerConfirm` quanto `passengerConfirm -> driverConfirm`. Somente quando ambos estão confirmados (ou exceção admin aplicável) o estado final validado é atingido e o `TripPassenger` transiciona (`ONBOARD` / `DROPPED_OFF`).
- **Racional**: Em cenários reais com conectividade intermitente, o passageiro frequentemente confirma antes do motorista (ou vice-versa). A comutatividade elimina falsos conflitos offline.

### 2. Snapshots Imutáveis de Tolerância (300s) e Cutoff (1800s)
- **Decisão**: `pickup_waits` armazena `tolerance_seconds = 300` e `passenger_cancellations` armazena `cutoff_snapshot_seconds = 1800` em cada registro.
- **Racional**: Cumpre as Seções 19 e 20 de `data-model-plataforma-transporte.md`, impedindo que mudanças futuras nas políticas de produto alterem retroativamente a auditoria.

## Risks / Trade-offs

- **[Risco] Liberação prematura de assento antes da dupla confirmação do desembarque**:
  → *Mitigação*: `TripPassenger` só transiciona de `ONBOARD` para `DROPPED_OFF` quando `Dropoff.state === 'VALIDATED_DROPOFF'`.

## Migration Plan

1. Criar migration `infrastructure/migrations/0014_transport_boarding_dropoff_noshow.sql`.
2. Execução via `migration-runner` idempotente.
