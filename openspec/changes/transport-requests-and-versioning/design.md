# Design

## Context

Com a conclusão do Incremento M3.1 (`work-services-and-scheduling`), o agendamento e aceite de escalas de trabalho estão operacionais.
O Incremento M3.2 conclui o Milestone M3 instituindo o módulo de solicitações de transporte corporativo (`TransportRequest`), assegurando versionamento imutável, diff estruturado, proteção de review invalidation e isolamento multi-company.

## Goals / Non-Goals

**Goals:**
- Criar o schema `transport` e as tabelas `transport.transport_requests`, `transport.transport_request_versions`, `transport.requested_passengers` e `transport.request_version_changes` com RLS obrigatório via `app.tenant_id` e FKs compostas tenant-aware.
- Modelar o agregado `TransportRequest` seguindo fielmente a máquina de estados (`DRAFT`, `SUBMITTED`, `CONFIRMED`, `REJECTED`, `CANCELLED`).
- Modelar versões imutáveis (`TransportRequestVersion`) com `UNIQUE (tenant_id, transport_request_id, version_no)` e snapshot de payload.
- Implementar `RequestVersionDiffCalculator` no domínio puro para computar diferenças estruturadas (`requestedPickupAt`, `requestedArrivalAt`, `pickupLocationId`, `destinationLocationId`, `passengers`) entre versões consecutivas.
- Garantir `review invalidation` atômico: comandos `confirm` e `reject` exigem `expectedVersionNo` e verificam igualdade com `current_version_no` sob lock otimista (`version`).
- Garantir gate de privacidade multi-company via `scopedClientCompanyId`.
- Orquestrar persistência transacional com publicação no Transactional Outbox e auditoria append-only em `audit.audit_records`.
- Expor endpoints REST validados via Zod em `TransportRequestController`.

**Non-Goals:**
- Conversão de solicitações confirmadas em viagens (`transport.trips`) e atribuição de motoristas/veículos (escopo do Milestone M4).
- Envio assíncrono de notificações externas (e-mail/push).

## Decisions

### 1. Imutabilidade de Versões e Proibição de PATCH Genérico
- **Decisão**: Mudanças materiais em uma solicitação de transporte são exclusivamente realizadas via `POST /transport-requests/:id/revisions`, criando uma nova linha em `transport.transport_request_versions` e incrementando `current_version_no` na tabela raiz.
- **Racional**: Cumpre a Seção 13 de `api-contracts-plataforma-transporte.md` e a Seção 12 de `data-model-plataforma-transporte.md`, garantindo histórico íntegro para auditoria e faturamento futuro sem sobreescrita silenciosa.

### 2. Review Invalidation via `expectedVersionNo` + Optimistic Locking
- **Decisão**: O comando de confirmação (`confirm`) e rejeição (`reject`) exige `expectedVersionNo`. Na transação de banco, o agregado valida `expectedVersionNo === currentVersionNo` e persiste com `WHERE version = $expectedAggregateVersion`.
- **Racional**: Impede que um operador aprove uma solicitação cuja versão foi modificada concorrentemente pela empresa cliente durante a análise, satisfazendo o gate obrigatório do Milestone M3.

### 3. Diff Estruturado Persistido em `transport.request_version_changes`
- **Decisão**: A cada nova revisão (`version_no > 1`), o motor de domínio `RequestVersionDiffCalculator` compara a versão anterior com a nova e grava as alterações em `transport.request_version_changes` (`field_path`, `old_value`, `new_value`).
- **Racional**: Permite consulta imediata via `GET /transport-requests/:id/versions/:versionNo/diff` sem precisar recomputar diffs complexos em tempo de leitura.

## Risks / Trade-offs

- **[Risco] Confirmação concorrente de versão desatualizada**:
  → *Mitigação*: Validação explícita de `expectedVersionNo` combinada com controle de versão otimista (`version`) na tabela `transport.transport_requests`.
- **[Risco] Vazamento de solicitações ou passageiros entre empresas clientes**:
  → *Mitigação*: RLS por `app.tenant_id`, FKs compostas tenant-aware e filtro mandatório por `client_company_id` quando o ator possui escopo de empresa cliente.

## Migration Plan

1. Criar migration `infrastructure/migrations/0011_transport_requests_and_versioning.sql`.
2. Execução via `migration-runner` idempotente.
