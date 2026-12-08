# Proposal: Hardening, Mandatory E2E Suite, Global RLS Audit & Pilot Readiness (M14 — Fechamento Etapa 10)

## Why
Para concluir o **Milestone M14 — Hardening / Pilot Readiness** (15º e último marco da Etapa 10 conforme `implementation-plan-plataforma-transporte.md` Seções 19 e 22 e `observability-dr-plataforma-transporte.md`), a plataforma precisa comprovar de forma automatizada o isolamento RLS global em todas as tabelas tenant-scoped, resiliência sob burst de emergências SOS, controle de taxa (rate-limiting com isolamento de prioridade para SOS), telemetria SLI sem alta cardinalidade de `tenant_id`, execução E2E completa de ponta-a-ponta e runbooks operacionais de DR e incidentes.

## What Changes
1. **Hardening de Aplicação e Observabilidade SLI (`apps/api/src/common/hardening/`)**:
   - `SlidingWindowRateLimiter`: rate limiter determinístico por chave/bucket com isolamento de prioridade (`SOS_CRITICAL` nunca compartilha cota com `REPORTING`/`PUBLIC_API`).
   - `PilotTelemetryService`: coletor leve de métricas técnicas/operacionais/segurança (p50/p95/p99 de latência, taxa de erro, triggers SOS, eventos de rate-limit, falhas de assinatura de webhook, tentativas cross-tenant) sem expor `tenant_id` como label de alta cardinalidade nem PII.
   - Endpoint `GET /health/sli` no `HealthController` expondo o snapshot SLI/SLO baseline para dashboards de piloto.
2. **Suíte Automatizada de Hardening, Carga SOS, Auditoria Global de RLS e E2E Crítica**:
   - Testes unitários (`pilot-hardening.spec.ts`): validam rate limiter com prioridade SOS, cálculo exato de percentis SLI e prevenção de alta cardinalidade.
   - Testes de integração/E2E (`pilot-e2e-hardening.integration-spec.ts`):
     - **Auditoria Global de RLS**: inspeciona `pg_class` em todos os schemas tenant-scoped da plataforma comprovando `relrowsecurity = true` e `relforcerowsecurity = true` em 100% das tabelas tenant-scoped.
     - **Fluxo E2E Completo**: Tenant → Client → Workforce → Fleet → TransportRequest → OptimizationEngine (Human-in-the-loop) → Trip Execution → Dual Boarding/Dropoff → Contract + PreInvoice + Dispute + Partial Invoice → NFS-e Fiscal → PIX Signed Webhook + Reconciliation → Materialized KPIs + Portability Bundle.
     - **SOS Concurrent Burst & Reconnect Storm Drill**: 20 acionamentos concorrentes (10 únicos + 10 replays) validando baixa latência, deduplicação idempotente e criação exata de alertas `CRITICAL` no CCO.
     - **Restore & Migration Checksum Drill**: restauração em banco limpo com verificação de integridade.
3. **Runbooks Operacionais e Pilot Readiness (`docs/runbooks/`)**:
   - `INCIDENT-AND-SOS-RUNBOOK.md`, `DR-BACKUP-RESTORE-RUNBOOK.md` e `PILOT-READINESS-CHECKLIST.md`.

## Fora de Escopo
- Provisionamento de conta cloud real de produção e pentest externo contratado por terceiros (executados na fase de implantação do ambiente de produção/piloto comercial).

## Documentos Arquiteturais Afetados
- `implementation-plan-plataforma-transporte.md` (Seções 19, 21, 22, 27, 28).
- `observability-dr-plataforma-transporte.md` (Seções 1–11).
- Confirmado: nenhuma alteração silenciosa na arquitetura aprovada.
