# Proposal

## Why

Empresas clientes precisam solicitar transporte de grupos de colaboradores com horários de embarque, origem, destino e necessidades especiais, mas solicitações frequentemente sofrem ajustes antes da confirmação operacional.
O Incremento M3.2 institui o agregado `TransportRequest` com versões imutáveis, cálculo automático de diff estruturado entre revisões, invalidação de revisão concorrente (review invalidation) e confirmação estrita da versão corrente, encerrando o Milestone M3 (`Services + Transport Requests`).

## What Changes

- Criação do schema `transport` e das tabelas `transport.transport_requests`, `transport.transport_request_versions`, `transport.requested_passengers` e `transport.request_version_changes` no PostgreSQL com RLS obrigatório via `app.tenant_id` e FKs compostas tenant-aware.
- Modelagem do agregado `TransportRequest` com máquina de estados oficial (`DRAFT`, `SUBMITTED`, `CONFIRMED`, `REJECTED`, `CANCELLED`).
- Versões imutáveis (`TransportRequestVersion`) numeradas sequencialmente com lista de passageiros solicitados (`RequestedPassenger`) e snapshot imutável do payload.
- Motor de diff estruturado (`RequestVersionDiffCalculator`) gerando entradas em `transport.request_version_changes` a cada nova revisão (`POST /transport-requests/:id/revisions`), vedando PATCH genérico para mudanças materiais.
- Proteção estrita de review invalidation: confirmação (`POST /transport-requests/:id/confirm`) exige `expectedVersionNo` igual à `current_version_no`; caso uma revisão tenha sido registrada durante a análise, a confirmação da versão obsoleta é rejeitada com HTTP 409.
- Gate de privacidade multi-company: representantes de empresa cliente só acessam e operam solicitações vinculadas à sua própria `client_company_id`.
- Publicação atômica de eventos no Transactional Outbox e auditoria append-only em `audit.audit_records`.
- Novo módulo NestJS `TransportRequestsModule` com endpoints REST validados via Zod em `TransportRequestController`.

## Out of Scope

- Planejamento, roteirização e criação de viagens (`transport.trips`, `transport.trip_stops` — escopo do Milestone M4).
- Notificações push/e-mail externas via providers (escopo de workers de notificação).

## Architectural Alignment

- Alinhado às seções 12 de `data-model-plataforma-transporte.md`, seção 2 de `state-machines-plataforma-transporte.md` e seção 13 de `api-contracts-plataforma-transporte.md`.
- Nenhuma alteração silenciosa à arquitetura aprovada.

## Capabilities

### New Capabilities
- `transport/transport-requests`: Gestão de solicitações de transporte corporativo com versões imutáveis, diff estruturado, review invalidation e confirmação auditada.

### Modified Capabilities
<!-- Nenhuma especificação anterior sofre alteração de comportamento contratual -->

## Impact

- Banco de Dados: nova migration `0011_transport_requests_and_versioning.sql`.
- Backend (`apps/api`): novo módulo `apps/api/src/modules/transport-requests` registrado em `AppModule`.
- Permissões RBAC: seed de permissões `transport_requests:read`, `transport_requests:write`, `transport_requests:review` e `transport_requests:admin`.
