# Proposal

## Why

Com solicitações de transporte confirmadas no Milestone M3 e recursos mestres qualificados no Milestone M2, a plataforma precisa materializar o núcleo operacional de viagens (`Trip`) impedindo que viagens impossíveis, superlotadas ou com recursos inelegíveis sejam confirmadas.
O Incremento M4.1 inaugura o Milestone M4 instituindo o ciclo de vida de `Trip`, paradas ordenadas (`TripStop`), passageiros embarcados por trecho (`TripPassenger`), alocações temporais históricas de motorista e veículo (`DriverAssignment`, `VehicleAssignment`), projeção de capacidade por segmento (`TripSegmentCapacity`) e o conjunto completo de `ConfirmTrip` guards.

## What Changes

- Criação das tabelas `transport.trips`, `transport.trip_stops`, `transport.trip_passengers`, `transport.driver_assignments`, `transport.vehicle_assignments` e `transport.trip_segment_capacity` com RLS obrigatório via `app.tenant_id`, FKs compostas tenant-aware e índice espacial GIST em `trip_stops.point`.
- Modelagem do agregado `Trip` com máquina de estados oficial (`DRAFT`, `PLANNED`, `CONFIRMED`, `IN_PROGRESS`, `COMPLETED`, `CANCELLED`, `TERMINATED`) e ciclo de vida de paradas `TripStop` (`PENDING`, `APPROACHING`, `ARRIVED`, `COMPLETED`, `SKIPPED`).
- Modelagem de alocações temporais imutáveis (`DriverAssignment`, `VehicleAssignment`) preservando histórico operacional (trocas encerram o intervalo anterior e criam novo registro sem sobrescrita).
- Motor de domínio `SegmentCapacityCalculator` calculando ocupação planejada e confirmada em cada segmento `[stop_i -> stop_{i+1}]`, bloqueando violações de capacidade física do veículo (incluindo múltiplos `seat_units` por passageiro).
- Implementação dos `ConfirmTrip` guards validando: elegibilidade de motorista e veículo (integrado ao `EligibilityService` do M2), compatibilidade CNH vs veículo, capacidade por segmento, ausência de conflito temporal de alocação do motorista e do veículo em outras viagens ativas, e coerência das paradas de embarque/desembarque.
- Publicação atômica de eventos no Transactional Outbox e auditoria append-only em `audit.audit_records`.
- Novo módulo NestJS `TripsModule` e endpoints REST em `TripController` validados com esquemas Zod.

## Out of Scope

- Interface de otimização (`OptimizerPort`), `PlanningSnapshot` e ciclo de vida de recomendações com aprovação humana (escopo do Incremento M4.2).
- Sincronização mobile offline-first e confirmação dupla motorista/passageiro de embarque/desembarque (escopo do Milestone M5).

## Architectural Alignment

- Alinhado às seções 14, 15 e 16 de `data-model-plataforma-transporte.md`, seções 4 e 5 de `state-machines-plataforma-transporte.md` e seções 16, 17 e 18 de `api-contracts-plataforma-transporte.md`.
- Nenhuma alteração silenciosa à arquitetura aprovada.

## Capabilities

### New Capabilities
- `transport/trip-core`: Ciclo de vida de viagens, paradas espaciais, passageiros por trecho, alocações temporais de motorista/veículo, capacidade por segmento e ConfirmTrip guards.

### Modified Capabilities
<!-- Nenhuma especificação anterior sofre alteração de comportamento contratual -->

## Impact

- Banco de Dados: nova migration `0012_transport_trips_and_capacity.sql`.
- Backend (`apps/api`): novo módulo `apps/api/src/modules/trips` registrado em `AppModule`.
- Permissões RBAC: seed de permissões `trips:read`, `trips:write`, `trips:confirm`, `trips:dispatch` e `trips:admin`.
