# transport/transport-requests Specification

## Purpose
Define os contratos comportamentais para solicitações de transporte corporativo com versões imutáveis, cálculo estruturado de diff entre revisões, invalidação de revisão concorrente e confirmação auditada.

## Requirements

### Requirement: Criação de Solicitações de Transporte com Versão Inicial Imutável
O sistema SHALL permitir a criação de solicitações de transporte associadas a uma empresa cliente, gerando a versão inicial imutável (`version_no = 1`) com horário solicitado, pontos de embarque e destino e lista não vazia de passageiros colaboradores do mesmo tenant.

#### Scenario: Criação válida de solicitação de transporte
- **WHEN** um operador cria uma solicitação de transporte em nome de uma empresa cliente com horário válido e passageiros válidos
- **THEN** o sistema cria a solicitação em status `DRAFT` com `current_version_no = 1`, persiste a versão inicial imutável e devolve HTTP 201

#### Scenario: Rejeição de solicitação sem passageiros
- **WHEN** uma requisição cria uma solicitação de transporte com lista de passageiros vazia
- **THEN** o sistema recusa a operação com erro de validação HTTP 400

### Requirement: Submissão e Revisão Imutável com Diff Estruturado
O sistema SHALL exigir criação de nova versão imutável (`POST /revisions`) para qualquer alteração material da solicitação, calculando e persistindo automaticamente o diff estruturado em relação à versão anterior.

#### Scenario: Submissão de solicitação em rascunho
- **WHEN** um operador submete uma solicitação em status `DRAFT`
- **THEN** o sistema altera o status para `SUBMITTED` preservando a versão vigente

#### Scenario: Criação de nova revisão com cálculo de diff
- **WHEN** um operador registra uma revisão em uma solicitação `DRAFT` ou `SUBMITTED` alterando horário ou passageiros
- **THEN** o sistema cria uma nova versão imutável incrementando `current_version_no`, preserva intacta a versão anterior e grava o diff estruturado campo a campo

#### Scenario: Bloqueio de revisão em solicitação já confirmada
- **WHEN** uma tentativa de revisão ocorre em uma solicitação já em status `CONFIRMED`
- **THEN** o sistema rejeita a operação com erro HTTP 409 pois alterações pós-confirmação exigem fluxo operacional específico

### Requirement: Review Invalidation e Confirmação da Versão Corrente
O sistema SHALL exigir que a confirmação ou rejeição de uma solicitação informe a versão revisada esperada, invalidando automaticamente tentativas baseadas em versões obsoletas após revisão concorrente.

#### Scenario: Confirmação bem-sucedida da versão corrente
- **WHEN** um revisor confirma uma solicitação `SUBMITTED` informando `expectedVersionNo` igual à `current_version_no`
- **THEN** o sistema transiciona o status para `CONFIRMED` e registra revisor e timestamp de confirmação

#### Scenario: Invalidação por revisão concorrente durante análise
- **WHEN** a solicitação recebe uma nova revisão durante a análise e o revisor tenta confirmar usando o número da versão anterior
- **THEN** o sistema bloqueia a confirmação retornando HTTP 409 indicando revisão obsoleta (`STALE_REQUEST_VERSION`)

#### Scenario: Rejeição justificada de solicitação
- **WHEN** um revisor rejeita uma solicitação `SUBMITTED` informando a versão corrente e motivo obrigatório
- **THEN** o sistema transiciona o status para `REJECTED` e grava a justificativa na auditoria

### Requirement: Gate de Privacidade Multi-Company e Isolamento Multitenant
O sistema SHALL isolar solicitações de transporte por tenant via RLS e restringir operações de representantes de empresa cliente exclusivamente às solicitações da própria `client_company_id`.

#### Scenario: Isolamento entre empresas clientes no mesmo tenant
- **WHEN** um representante da empresa cliente A consulta ou tenta revisar uma solicitação da empresa cliente B
- **THEN** o sistema nega acesso retornando HTTP 404 sem expor dados da outra empresa

### Requirement: Emissão Confiável no Outbox e Auditoria Imutável
O sistema SHALL publicar eventos no Transactional Outbox e registrar entradas imutáveis em `audit.audit_records` para criação, submissão, revisão, confirmação, rejeição e cancelamento de solicitações.

#### Scenario: Publicação atômica em transação
- **WHEN** uma solicitação de transporte é revisada ou confirmada
- **THEN** o sistema grava o evento correspondente no Transactional Outbox e o registro de auditoria na mesma transação
