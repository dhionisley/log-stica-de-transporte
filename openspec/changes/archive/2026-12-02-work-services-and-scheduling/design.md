# Design

## Context

Com o encerramento do Milestone M2 (Operational Master Data), as entidades base (Empresas Clientes, Pessoas, Colaboradores, Veículos, Motoristas e Locais Operacionais) estão completamente estabelecidas.
O Incremento M3.1 dá início ao Milestone M3 institui a programação e oferta de serviços/escalas de trabalho de colaboradores (`WorkService`), com governança temporal de aceite, recusa, desistências e prevenção estrita de conflitos de agenda.

## Goals / Non-Goals

**Goals:**
- Criar as tabelas `service.work_services`, `service.service_acceptances` e `service.withdrawal_requests` com RLS estrito e chaves estrangeiras compostas tenant-aware.
- Modelar o agregado de domínio `WorkService` com ciclo de vida formal (`OFFERED`, `ACCEPTED`, `REFUSED`, `EXPIRED`, `CANCELLED`, `COMPLETED`).
- Implementar as entidades `ServiceAcceptance` e `WithdrawalRequest` para rastreamento imutável de decisões do colaborador e solicitações de desligamento.
- Implementar o motor de domínio `SchedulingConflictDetector` para detectar sobreposições de horários e assegurar intervalo mínimo de deslocamento entre locais distintos.
- Garantir concorrência otimista via coluna `version` em `service.work_services`.
- Assegurar o gate de privacidade multi-company (uma empresa cliente nunca visualiza escalas de colaboradores prestadas a outro contratante).
- Publicação atômica de eventos no Transactional Outbox e auditoria append-only em `audit.audit_records`.
- Expor API REST com endpoints validados via Zod em `WorkServiceController`.

**Non-Goals:**
- Solicitações agregadas de transporte de passageiros (`transport.transport_requests` - escopo do Incremento M3.2).
- Alocação e despacho de viagens veiculares (`Trip` - escopo do Milestone M4).

## Decisions

### 1. Detecção de Conflitos e Intervalo de Deslocamento
- **Decisão**: O `SchedulingConflictDetector` avalia:
  1. Sobreposição direta de intervalos `[starts_at, ends_at]` para o mesmo colaborador;
  2. Intervalo de trânsito mínimo: se dois serviços consecutivos ocorrerem em locais operacionais distintos (`location_id`), exige um tempo mínimo de 60 minutos entre o término do primeiro e o início do próximo.
- **Racional**: Garante que o colaborador tenha tempo hábil de locomoção entre diferentes fábricas ou bases de clientes, evitando absenteísmo e atrasos operacionais.

### 2. Histórico de Aceites e Desistências em Tabelas Separadas
- **Decisão**: Utilizar `service.service_acceptances` (append-only) e `service.withdrawal_requests` em vez de colunas de texto livre na tabela principal.
- **Racional**: Respeita a Seção 11 de `data-model-plataforma-transporte.md`, provendo rastreabilidade jurídica imutável de todas as manifestações do colaborador para fins de auditoria trabalhista e comprovação de escalas.

### 3. Gate de Privacidade Multi-Company
- **Decisão**: Na camada de repositório e aplicação, consultas originadas por representantes ou supervisores de uma empresa cliente (`client_company_id`) são obrigatoriamente filtradas por essa empresa, além da restrição de tenant via RLS.
- **Racional**: Um colaborador pode ter múltiplos vínculos empregatícios com diferentes empresas cadastradas no mesmo tenant; uma empresa cliente nunca deve ter conhecimento das escalas prestadas a concorrentes ou outros clientes.

## Risks / Trade-offs

- **[Risco] Ofertas de serviço expiradas sem resposta bloqueando a agenda do colaborador**:
  → *Mitigação*: Verificação de `acceptance_deadline` pelo domínio; ofertas que ultrapassam o prazo limite sem aceite são consideradas expiradas (`EXPIRED`) e não bloqueiam novos agendamentos.
- **[Risco] Conflito de concorrência em aceite simultâneo de escalas**:
  → *Mitigação*: Concorrência otimista via coluna `version` e transação isolada por tenant no PostgreSQL.

## Migration Plan

1. Criar migration `infrastructure/migrations/0010_service_work_services_and_scheduling.sql`.
2. Execução via `migration-runner` idempotente.
