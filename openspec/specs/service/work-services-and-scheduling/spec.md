# service/work-services-and-scheduling Specification

## Purpose
Define os contratos comportamentais para agendamento de serviços de trabalho de colaboradores, aceite/recusa formal com prazo limite, solicitações de desistência e prevenção de conflitos de agenda.

## Requirements

### Requirement: Agendamento de Serviços de Trabalho
O sistema SHALL permitir o agendamento de serviços de trabalho vinculados a uma empresa cliente, colaborador e local operacional, com horário de início, término opcional e prazo limite para manifestação de aceite.

#### Scenario: Agendamento de escala com sucesso
- **WHEN** um operador cria um serviço de trabalho com dados válidos e sem conflito de horário
- **THEN** o sistema persiste o serviço com status `OFFERED` e prazo de aceite futuro com HTTP 201

#### Scenario: Rejeição de agendamento com data no passado
- **WHEN** um operador submete uma escala com horário de início anterior ao momento atual
- **THEN** o sistema recusa a operação com erro de validação HTTP 400

### Requirement: Aceite, Recusa e Expiração de Serviços
O sistema SHALL permitir que o colaborador manifeste aceite ou recusa formal ao serviço oferecido antes do prazo limite estipulado, expirando automaticamente ofertas sem manifestação tempestiva.

#### Scenario: Aceite tempestivo pelo colaborador
- **WHEN** o colaborador aceita uma escala com status `OFFERED` antes do prazo de expiração
- **THEN** o sistema altera o status para `ACCEPTED` e registra a decisão em `service.service_acceptances`

#### Scenario: Recusa justificada pelo colaborador
- **WHEN** o colaborador recusa uma escala informando justificativa antes do prazo
- **THEN** o sistema altera o status para `REFUSED` e grava o motivo na auditoria de aceites

#### Scenario: Bloqueio de manifestação após o prazo limite
- **WHEN** uma tentativa de aceite ou recusa ocorre após o prazo de `acceptance_deadline`
- **THEN** o sistema rejeita a ação com erro HTTP 409 indicando oferta expirada

### Requirement: Solicitação e Revisão de Desistência
O sistema SHALL permitir que o colaborador solicite desistência justificada de um serviço previamente aceito, submetendo a requisição a workflow de aprovação operacional.

#### Scenario: Registro de solicitação de desistência
- **WHEN** um colaborador solicita desistência de um serviço com status `ACCEPTED` informando motivo válido
- **THEN** o sistema registra a solicitação com status `PENDING` em `service.withdrawal_requests`

#### Scenario: Aprovação da desistência pelo operador
- **WHEN** um operador com permissão aprova a solicitação de desistência pendente
- **THEN** o sistema cancela o serviço de trabalho (`CANCELLED`) e libera a escala do colaborador

### Requirement: Detecção de Conflitos de Agenda e Tempo de Deslocamento
O sistema SHALL validar a disponibilidade da agenda do colaborador, bloqueando escalas sobrepostas ou com intervalo inferior ao tempo mínimo de deslocamento necessário entre locais.

#### Scenario: Bloqueio de escala sobreposta para o mesmo colaborador
- **WHEN** uma nova escala é ofertada a um colaborador em horário conflitante com outro serviço aceito
- **THEN** o sistema bloqueia o agendamento retornando conflito HTTP 409 com detalhes da sobreposição

### Requirement: Gate de Privacidade Multi-Company
O sistema SHALL restringir as consultas de serviços de trabalho por empresa cliente, garantindo que um contratante nunca visualize escalas, alocações ou vínculos de colaboradores com outras empresas.

#### Scenario: Consulta restrita ao contratante autorizado
- **WHEN** um operador vinculado a uma empresa cliente lista serviços de trabalho
- **THEN** o sistema retorna exclusivamente escalas vinculadas à sua própria empresa cliente

### Requirement: Publicação no Transactional Outbox e Auditoria Imutável
O sistema SHALL publicar eventos no Transactional Outbox e registrar entradas imutáveis de auditoria para cada criação de serviço, decisão de aceite/recusa e aprovação de desistência.

#### Scenario: Emissão atômica de eventos de serviço
- **WHEN** um serviço de trabalho é ofertado, aceito ou cancelado
- **THEN** o sistema grava o evento no Transactional Outbox e o registro de auditoria na mesma transação
