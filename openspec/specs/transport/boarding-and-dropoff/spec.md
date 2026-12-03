# transport/boarding-and-dropoff Specification

## Purpose
Define os contratos comportamentais para dupla confirmação de embarque e desembarque de passageiros em qualquer ordem, exceção administrativa com contestação, espera e no-show com tolerância de 5 minutos e cancelamento de passageiro com cutoff de 30 minutos.

## Requirements

### Requirement: Dupla Confirmação de Embarque em Qualquer Ordem
O sistema SHALL validar o embarque de um passageiro quando ambos motorista e passageiro confirmarem a operação, independentemente da ordem física das confirmações, transicionando o passageiro para `ONBOARD`.

#### Scenario: Motorista confirma primeiro e passageiro confirma depois
- **WHEN** o motorista confirma o embarque (`DRIVER_CONFIRMED`) e posteriormente o passageiro confirma
- **THEN** o sistema valida o embarque (`VALIDATED`), atualiza o passageiro para `ONBOARD` e grava eventos append-only em `boarding_events`

#### Scenario: Passageiro confirma primeiro e motorista confirma depois
- **WHEN** o passageiro confirma o embarque antes do motorista (`PASSENGER_CONFIRMED`) e depois o motorista confirma
- **THEN** o sistema valida o embarque (`VALIDATED`) sem rejeitar a ordem inversa

### Requirement: Exceção Administrativa e Contestação de Embarque
O sistema SHALL permitir exceção administrativa auditada quando o motorista confirmou o embarque mas o passageiro não pôde confirmar, permitindo ao passageiro posteriormente confirmar (`VALIDATED`) ou contestar (`CONTESTED`) sem apagar evidências.

#### Scenario: Exceção administrativa seguida de contestação pelo passageiro
- **WHEN** um administrador aplica exceção após confirmação do motorista (`OPERATIONALLY_ACCEPTED_PASSENGER_PENDING`) e o passageiro contesta informando motivo
- **THEN** o sistema transiciona o embarque para `CONTESTED`, registra a disputa em `boarding_disputes` e preserva o histórico operacional

### Requirement: Espera e No-Show com Tolerância de 5 Minutos
O sistema SHALL controlar a janela de tolerância de 300 segundos (5 minutos) a partir da chegada do veículo, rejeitando fechamento como `NO_SHOW` antes do decurso da tolerância e permitindo fechamento após 5 minutos sem autorização adicional.

#### Scenario: Bloqueio de no-show precoce antes dos 5 minutos
- **WHEN** o motorista tenta registrar `NO_SHOW` antes de decorridos 300 segundos do início da tolerância
- **THEN** o sistema recusa a operação com erro HTTP 409 (`TOLERANCE_WINDOW_ACTIVE`)

#### Scenario: Registro válido de no-show após 5 minutos
- **WHEN** decorrem 300 segundos ou mais desde o início da tolerância e o motorista encerra a espera
- **THEN** o sistema registra o resultado `NO_SHOW` com snapshot `tolerance_seconds = 300` e atualiza o passageiro para `NO_SHOW`

### Requirement: Cancelamento de Passageiro com Cutoff de 30 Minutos
O sistema SHALL permitir cancelamento comum pelo passageiro somente quando solicitado com pelo menos 1800 segundos (30 minutos) de antecedência em relação ao embarque previsto, exigindo fluxo administrativo excepcional dentro da janela inferior a 30 minutos.

#### Scenario: Cancelamento válido pelo passageiro com antecedência >= 30 minutos
- **WHEN** o passageiro solicita cancelamento com 30 minutos ou mais de antecedência
- **THEN** o sistema aprova o cancelamento com snapshot `cutoff_snapshot_seconds = 1800` e altera o passageiro para `CANCELLED`

#### Scenario: Rejeição de cancelamento comum dentro da janela inferior a 30 minutos
- **WHEN** o passageiro solicita cancelamento comum com menos de 30 minutos para o horário previsto
- **THEN** o sistema rejeita o comando com HTTP 409 (`CANCELLATION_CUTOFF_EXCEEDED`), permitindo apenas cancelamento excepcional administrativo

### Requirement: Dupla Confirmação de Desembarque e Liberação de Assento
O sistema SHALL validar o desembarque por dupla confirmação motorista e passageiro em qualquer ordem sem liberar o assento prematuramente antes de `VALIDATED_DROPOFF`, atualizando o passageiro para `DROPPED_OFF` após validação.

#### Scenario: Desembarque validado libera assento
- **WHEN** motorista e passageiro confirmam o desembarque (em qualquer ordem)
- **THEN** o sistema marca o desembarque como `VALIDATED_DROPOFF` e atualiza o passageiro para `DROPPED_OFF`
