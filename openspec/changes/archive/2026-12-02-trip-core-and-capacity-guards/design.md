# Design

## Context

Com os Milestones M0, M1, M2 e M3 concluídos, temos base multitenant, empresas clientes, colaboradores, motoristas, veículos com motor de elegibilidade, locais/geofences PostGIS e solicitações de transporte versionadas.
O Incremento M4.1 implementa o núcleo operacional de viagens (`Trip`), paradas (`TripStop`), passageiros (`TripPassenger`), alocações temporais de motorista e veículo, projeção de capacidade por segmento e o gate completo de `ConfirmTrip` guards.

## Goals / Non-Goals

**Goals:**
- Criar tabelas `transport.trips`, `transport.trip_stops`, `transport.trip_passengers`, `transport.driver_assignments`, `transport.vehicle_assignments` e `transport.trip_segment_capacity` com RLS via `app.tenant_id` e FKs compostas tenant-aware.
- Modelar o agregado `Trip` e entidades `TripStop`, `TripPassenger`, `DriverAssignment` e `VehicleAssignment` em domínio puro sem acoplamento a framework ou ORM.
- Implementar `SegmentCapacityCalculator` calculando ocupação planejada e confirmada em cada segmento `[stop_i -> stop_{i+1}]`.
- Integrar `EligibilityService` (do módulo `fleet`) na avaliação de `ConfirmTrip` guards, garantindo que recursos inelegíveis nunca sejam confirmados.
- Verificar conflitos temporais de alocação de motorista e veículo em viagens ativas (`CONFIRMED` / `IN_PROGRESS`) no mesmo tenant.
- Persistir alocações históricas sem sobrescrita (encerrar `effective_to` com `REPLACED` e inserir nova alocação `ACTIVE`).
- Publicar eventos confiáveis no Transactional Outbox e auditoria imutável em `audit.audit_records`.
- Expor endpoints REST em `TripController` validados via Zod.

**Non-Goals:**
- `OptimizerPort`, `PlanningSnapshot` e ciclo de vida de recomendações human-in-the-loop (Incremento M4.2).
- Sincronização offline-first e dupla confirmação de embarque/desembarque (Milestone M5).

## Decisions

### 1. Capacidade por Segmento como Invariante de Domínio + Projeção Persistida
- **Decisão**: O cálculo oficial de ocupação por trecho (`SegmentCapacityCalculator`) deriva dos passageiros ativos (`status NOT IN ('CANCELLED', 'NO_SHOW')`) sobre os segmentos consecutivos ordenados por `sequence_no`, e é materializado na tabela `transport.trip_segment_capacity` a cada planejamento ou confirmação.
- **Racional**: Cumpre a Seção 16 de `data-model-plataforma-transporte.md`, permitindo viagens multi-paradas onde assentos são liberados em paradas intermediárias e reutilizados em trechos posteriores sem jamais violar a capacidade física do veículo.

### 2. Alocações Temporais Append-Only
- **Decisão**: `transport.driver_assignments` e `transport.vehicle_assignments` nunca sobrescrevem o registro anterior em trocas operacionais; encerram `effective_to` + `status = 'REPLACED'` e inserem novo registro `ACTIVE`, atualizando os ponteiros `current_driver_assignment_id` e `current_vehicle_assignment_id` em `transport.trips`.
- **Racional**: Cumpre a Seção 15 de `data-model-plataforma-transporte.md`, assegurando rastreabilidade completa para faturamento, ocorrências e auditoria trabalhista/operacional.

### 3. ConfirmTrip Guards Centralizados na Camada de Aplicação + Domínio
- **Decisão**: Antes de transicionar para `CONFIRMED`, `TripManagementService.confirm` verifica em transação tenant-scoped:
  1. Presença de motorista e veículo alocados ativos;
  2. Elegibilidade de motorista, veículo e compatibilidade CNH via `EligibilityService.evaluatePair(driver, vehicle, trip.plannedStartAt)`;
  3. Validação de capacidade por segmento via `SegmentCapacityCalculator.validate(stops, passengers, vehicle.capacity)`;
  4. Ausência de conflito temporal do motorista e do veículo em outras viagens `CONFIRMED` ou `IN_PROGRESS` cuja janela `[planned_start_at, planned_end_at]` se sobrepõe;
  5. Transição da máquina de estados `trip.confirm()`.
- **Racional**: Garante que nenhuma viagem impossível seja confirmada, cumprindo rigorosamente o gate do Milestone M4.

## Risks / Trade-offs

- **[Risco] Confirmação simultânea de duas viagens disputando o mesmo veículo ou motorista**:
  → *Mitigação*: Verificação de janela sobreposta em transação isolada + controle de versão otimista (`version`) nas viagens.
- **[Risco] Alteração posterior de cadastro de endereço corrompendo histórico da viagem**:
  → *Mitigação*: Cada `TripStop` persiste `location_snapshot jsonb` e `point geography(Point, 4326)` imutáveis no momento do planejamento.

## Migration Plan

1. Criar migration `infrastructure/migrations/0012_transport_trips_and_capacity.sql`.
2. Execução via `migration-runner` idempotente.
