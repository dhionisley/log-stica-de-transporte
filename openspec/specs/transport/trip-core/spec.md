# transport/trip-core Specification

## Purpose
Define os contratos comportamentais para o núcleo operacional de viagens (`Trip`), paradas ordenadas com coordenadas espaciais, passageiros por trecho, alocações temporais históricas de motorista e veículo, cálculo de capacidade por segmento e guardas mandatórias de confirmação.

## Requirements

### Requirement: Planejamento de Viagem com Paradas e Passageiros Coerentes
O sistema SHALL permitir criar e planejar uma viagem com sequência ordenada de paradas contendo snapshot de endereço e ponto geográfico WGS 84, vinculando passageiros a paradas válidas de embarque e desembarque onde o embarque precede o desembarque.

#### Scenario: Planejamento válido de viagem
- **WHEN** um operador planeja uma viagem com pelo menos duas paradas ordenadas e passageiros com `pickup_stop` anterior a `dropoff_stop`
- **THEN** o sistema persiste a viagem em status `PLANNED`, suas paradas e passageiros, e retorna HTTP 201

#### Scenario: Rejeição de passageiro com embarque posterior ao desembarque
- **WHEN** um passageiro é associado a uma parada de embarque com `sequence_no` maior ou igual à parada de desembarque
- **THEN** o sistema recusa o planejamento com erro de validação HTTP 400

### Requirement: Alocações Temporais Históricas de Motorista e Veículo
O sistema SHALL registrar alocações de motorista e veículo como intervalos temporais imutáveis com snapshot de elegibilidade e capacidade física, encerrando o intervalo anterior em caso de substituição sem sobrescrever o histórico.

#### Scenario: Alocação inicial de motorista e veículo elegíveis
- **WHEN** um operador atribui motorista e veículo elegíveis a uma viagem em planejamento
- **THEN** o sistema cria registros ativos em `driver_assignments` e `vehicle_assignments` com snapshots de elegibilidade e capacidade

#### Scenario: Substituição de veículo preservando histórico
- **WHEN** o veículo alocado a uma viagem é substituído por outro veículo elegível
- **THEN** o sistema encerra o assignment anterior marcando `effective_to` e status `REPLACED`, e cria um novo assignment `ACTIVE`

### Requirement: Cálculo e Proteção de Capacidade por Segmento
O sistema SHALL calcular a ocupação planejada de assentos em cada segmento consecutivo entre paradas levando em conta embarques, desembarques e `seat_units` por passageiro, persistindo a projeção por trecho e rejeitando qualquer trecho que ultrapasse a capacidade física do veículo.

#### Scenario: Viagem aprovada com renovação de assentos entre trechos
- **WHEN** um veículo com capacidade para 2 lugares transporta 2 passageiros do trecho 1→2, desembarca 1 na parada 2 e embarca 1 novo passageiro do trecho 2→3
- **THEN** o sistema calcula ocupação máxima de 2 em cada segmento e aprova a capacidade da viagem

#### Scenario: Bloqueio por superlotação em segmento intermediário
- **WHEN** a soma de `seat_units` de passageiros simultaneamente a bordo em qualquer segmento supera a capacidade física do veículo alocado
- **THEN** o sistema bloqueia a confirmação retornando HTTP 409 com código `SEGMENT_CAPACITY_EXCEEDED`

### Requirement: ConfirmTrip Guards e Conflito Temporal de Recursos
O sistema SHALL validar obrigatoriamente na confirmação da viagem a elegibilidade atual de motorista e veículo, a compatibilidade de categoria da CNH, a capacidade por segmento e a ausência de sobreposição temporal do motorista ou veículo em outra viagem ativa.

#### Scenario: Bloqueio de confirmação com motorista ou veículo inelegível
- **WHEN** é solicitada a confirmação de uma viagem cujo motorista está suspenso ou com CNH vencida/incompatível, ou cujo veículo está em manutenção
- **THEN** o sistema bloqueia a confirmação com HTTP 409 listando explicitamente os códigos de inelegibilidade

#### Scenario: Bloqueio por conflito temporal de motorista ou veículo
- **WHEN** é solicitada a confirmação de uma viagem cujo motorista ou veículo já possui alocação ativa sobreposta em outra viagem confirmada ou em andamento
- **THEN** o sistema bloqueia a confirmação com HTTP 409 indicando conflito de agenda de recurso

#### Scenario: Confirmação aprovada com todos os guards satisfeitos
- **WHEN** todos os guards de elegibilidade, capacidade por segmento e disponibilidade temporal são atendidos
- **THEN** o sistema transiciona a viagem para `CONFIRMED` e persiste a projeção de capacidade por segmento

### Requirement: Ciclo de Vida Operacional de Viagem e Paradas
O sistema SHALL controlar as transições válidas do ciclo de vida da viagem (`DRAFT` → `PLANNED` → `CONFIRMED` → `IN_PROGRESS` → `COMPLETED`, além de `CANCELLED` e `TERMINATED`) e das paradas (`PENDING` → `APPROACHING` → `ARRIVED` → `COMPLETED` / `SKIPPED`).

#### Scenario: Execução sequencial do despacho à conclusão
- **WHEN** uma viagem confirmada é despachada (`IN_PROGRESS`), suas paradas registram chegada e conclusão, e a viagem é finalizada
- **THEN** o sistema atualiza os timestamps reais (`actual_start_at`, `actual_end_at`) e transiciona o status para `COMPLETED`

#### Scenario: Encerramento excepcional auditado
- **WHEN** uma viagem confirmada ou em andamento é encerrada excepcionalmente informando justificativa obrigatória
- **THEN** o sistema transiciona o status para `TERMINATED` registrando motivo e auditoria

### Requirement: Emissão Confiável no Outbox e Auditoria Append-Only
O sistema SHALL publicar eventos no Transactional Outbox e gravar registros imutáveis em `audit.audit_records` para planejamento, alocação, confirmação, despacho, conclusão, cancelamento e encerramento excepcional de viagens.

#### Scenario: Publicação atômica em transação de banco
- **WHEN** uma viagem é confirmada ou tem recurso substituído
- **THEN** o sistema grava na mesma transação o evento no Outbox e a entrada de auditoria
