# Proposal

## Why

Durante a execução de uma viagem, o embarque e o desembarque de passageiros precisam ser validados de forma auditável, resiliente a perda de conectividade e protegida contra disputas e fraudes.
O Incremento M5.1 institui o núcleo operacional de embarque/desembarque com dupla confirmação em qualquer ordem (`Boarding`, `Dropoff`), exceção administrativa com direito de contestação (`CONTESTED`), tolerância oficial de 5 minutos para no-show (`PickupWait`), cancelamento pelo passageiro com cutoff de 30 minutos (`PassengerCancellation`) e liberação de assento pós-desembarque validado.

## What Changes

- Criação das tabelas `transport.boardings`, `transport.boarding_events`, `transport.boarding_disputes`, `transport.pickup_waits`, `transport.passenger_cancellations`, `transport.dropoffs` e `transport.dropoff_events` com RLS via `app.tenant_id` e FKs compostas tenant-aware.
- Modelagem dos agregados `Boarding` e `Dropoff` suportando dupla confirmação motorista + passageiro em **qualquer ordem** (motorista primeiro ou passageiro primeiro -> `VALIDATED` / `VALIDATED_DROPOFF`), além de exceção administrativa (`OPERATIONALLY_ACCEPTED_PASSENGER_PENDING`) e contestação (`CONTESTED`) preservando a continuidade operacional.
- Modelagem de `PickupWait` com snapshot imutável de tolerância (`tolerance_seconds = 300`, 5 minutos), bloqueando fechamento como `NO_SHOW` antes do término da janela.
- Modelagem de `PassengerCancellation` com snapshot imutável de cutoff (`cutoff_snapshot_seconds = 1800`, 30 minutos), bloqueando cancelamento comum dentro da janela inferior a 30 min e permitindo fluxo administrativo excepcional auditado.
- Sincronização do status do `TripPassenger` (`ONBOARD`, `DROPPED_OFF`, `NO_SHOW`, `CANCELLED`) com atualização de `confirmed_occupancy` em `transport.trip_segment_capacity`.
- Novo módulo NestJS `BoardingModule` com `PostgresBoardingRepository`, `BoardingManagementService` e `BoardingController`, publicação no Transactional Outbox e auditoria append-only.

## Out of Scope

- Protocolo batch de sincronização offline `/mobile/sync` e `OperationPackage` (escopo do Incremento M5.2).

## Architectural Alignment

- Alinhado às seções 18, 19, 20 e 21 de `data-model-plataforma-transporte.md` e seções 6, 7, 8, 9 e 10 de `state-machines-plataforma-transporte.md`.

## Capabilities

### New Capabilities
- `transport/boarding-and-dropoff`: Dupla confirmação de embarque e desembarque em qualquer ordem, exceção administrativa com contestação, no-show com tolerância de 5 minutos e cancelamento com cutoff de 30 minutos.

### Modified Capabilities
<!-- Nenhuma especificação anterior sofre alteração de comportamento contratual -->

## Impact

- Banco de Dados: nova migration `0014_transport_boarding_dropoff_noshow.sql`.
- Backend (`apps/api`): novo módulo `apps/api/src/modules/boarding` registrado em `AppModule`.
- Permissões RBAC: seed `boarding:read`, `boarding:driver`, `boarding:passenger`, `boarding:admin`.
