# Proposal

## Why

Para organizar e coordenar as jornadas de trabalho dos colaboradores e o atendimento aos clientes contratantes, a plataforma necessita de uma gestão confiável de escalas e serviços de trabalho (`WorkService`).
O Incremento M3.1 introduz o agendamento de turnos de trabalho, aceite ou recusa formal pelo colaborador com deadline, solicitação de desistência/desligamento auditada, detecção de conflitos de agenda com abstração de tempo de deslocamento, e garantia do gate de privacidade multi-company.

## What Changes

- Criação das tabelas `service.work_services`, `service.service_acceptances` e `service.withdrawal_requests` com RLS estrito habilitado via `app.tenant_id`.
- Chaves estrangeiras compostas tenant-aware com `platform.tenants`, `crm.client_companies`, `workforce.employees` e `service.service_locations`.
- Modelagem do agregado `WorkService` com máquina de estados (`OFFERED`, `ACCEPTED`, `REFUSED`, `EXPIRED`, `CANCELLED`, `COMPLETED`).
- Registro histórico imutável de decisões de aceite/recusa em `service.service_acceptances` e solicitações de desistência em `service.withdrawal_requests`.
- Motor de detecção de conflito de agenda (`SchedulingConflictDetector`), prevenindo sobreposição de escalas para o mesmo colaborador e garantindo intervalo de tempo de deslocamento mínimo.
- Gate de privacidade multi-company: uma empresa cliente nunca pode visualizar escalas ou vínculos de colaboradores em outras empresas contratantes.
- Implementação de `PostgresWorkServiceRepository` e `WorkServiceManagementService` com publicação confiável no Transactional Outbox e auditoria append-only em `audit.audit_records`.
- Criação de controllers REST protegidos por RBAC e autenticação JWT.

## Capabilities

### New Capabilities
- `service/work-services-and-scheduling`: Gestão de serviços e escalas de colaboradores, aceite/recusa, desistências e prevenção de conflitos de agenda.

### Modified Capabilities
<!-- Nenhuma especificação anterior sofre alteração de comportamento contratual -->

## Impact

- Banco de Dados: nova migration `0010_service_work_services_and_scheduling.sql`.
- Backend (`apps/api`): novo submódulo em `apps/api/src/modules/services` ou extensão de `service`.
- Permissões RBAC: inserção de permissões `services:read`, `services:write`, `services:admin` e `services:accept`.
