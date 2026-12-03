# transport/planning-and-recommendations Specification

## Purpose
Define os contratos comportamentais para o histórico imutável de planos de rota, snapshots de planejamento reproduzíveis, interface de otimização desacoplada com planejador determinístico e ciclo de vida human-in-the-loop de recomendações operacionais.

## Requirements

### Requirement: Planos de Rota Históricos por Viagem
O sistema SHALL permitir registrar planos de rota com provedor, distância em metros, duração estimada e geometria PostGIS `LineString`, preservando o histórico de planos anteriores como `SUPERSEDED` ao ativar um novo plano.

#### Scenario: Geração de plano de rota e preservação do histórico
- **WHEN** um operador registra um novo plano de rota para uma viagem que já possuía um plano ativo
- **THEN** o sistema marca o plano anterior como `SUPERSEDED`, persiste o novo plano como `ACTIVE` e atualiza a referência ativa na viagem

### Requirement: Snapshots Imutáveis e Geração Determinística de Recomendações
O sistema SHALL capturar um `PlanningSnapshot` imutável com hash SHA-256 dos insumos operacionais e invocar a porta de otimização para gerar recomendações ranqueadas contendo impacto estimado e proposta estruturada sem alterar nenhuma viagem diretamente.

#### Scenario: Geração de recomendação sem mutação automática da viagem
- **WHEN** o otimizador determinístico executa sobre um `PlanningSnapshot` com recursos elegíveis
- **THEN** o sistema persiste o snapshot e cria recomendações em status `GENERATED`, mantendo o estado atual das viagens inalterado

#### Scenario: Detecção de inviabilidade explícita
- **WHEN** não existe veículo e motorista elegíveis com capacidade suficiente para atender o snapshot
- **THEN** o otimizador retorna explicitamente diagnóstico `INFEASIBLE` com motivos detalhados sem criar propostas inválidas

### Requirement: Ciclo de Vida Human-in-the-Loop e Revalidação na Aplicação
O sistema SHALL exigir revisão e aprovação humana explícita para qualquer recomendação operacional, revalidando invariantes de domínio e estado atual antes de aplicar a mudança na viagem e marcando como `STALE` recomendações expiradas ou baseadas em estado alterado.

#### Scenario: Aprovação humana e aplicação bem-sucedida da recomendação
- **WHEN** um revisor inicia análise (`UNDER_REVIEW`) e aprova uma recomendação válida cuja viagem alvo não sofreu alteração divergente
- **THEN** o sistema executa o comando de domínio correspondente, transiciona a recomendação para `APPLIED` e grava `RecommendationApplication` com status `SUCCEEDED`

#### Scenario: Bloqueio de aplicação quando o estado mudou (STALE)
- **WHEN** a viagem alvo teve sua versão alterada após a geração da recomendação ou o prazo `valid_until` expirou
- **THEN** o sistema impede a mutação da viagem, marca a recomendação como `STALE` e registra `RecommendationApplication` com status `STALE` e motivo explícito

#### Scenario: Rejeição humana auditada
- **WHEN** um revisor rejeita uma recomendação informando justificativa obrigatória
- **THEN** o sistema altera o status para `REJECTED` e preserva a viagem sem alterações

### Requirement: Timeline Operacional Consolidada da Viagem
O sistema SHALL fornecer consulta de timeline consolidada para uma viagem agregando cronologicamente paradas, histórico de alocações de motorista e veículo, planos de rota e recomendações operacionais.

#### Scenario: Consulta da timeline completa da viagem
- **WHEN** um operador consulta a timeline de uma viagem do seu tenant
- **THEN** o sistema retorna os marcos ordenados cronologicamente contendo tipo, timestamp e metadados do evento operacional

### Requirement: Emissão Confiável no Outbox e Auditoria Imutável
O sistema SHALL publicar eventos no Transactional Outbox e gravar registros append-only em `audit.audit_records` para criação de planos de rota, geração de recomendações, aprovação, rejeição e aplicação operacional.

#### Scenario: Publicação atômica em transação de banco
- **WHEN** uma recomendação é aprovada e aplicada à viagem
- **THEN** o sistema grava na mesma transação o comando aplicado, o registro de aplicação, o evento no Outbox e a entrada de auditoria
