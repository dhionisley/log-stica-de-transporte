# Proposal: Analytics Projections, Scoped Exports, Public API v1 & Signed Outbound Webhooks (M13)

## Why
Com os núcleos operacionais, de otimização, faturamento, fiscal e pagamentos completos (M0–M12), o **Milestone M13 — Analytics + Exports + Integrations** entrega visibilidade executiva sem impactar o banco transacional, exportações auditadas e portabilidade LGPD por tenant, API pública v1 autenticada por chaves de API com escopo e webhooks de saída assinados com retry conforme `implementation-plan-plataforma-transporte.md` (Seção 18) e `data-model-plataforma-transporte.md` (Seções 39–41).

## What Changes
1. **Migration `0027_reporting_exports_and_public_integrations.sql`** criando schema `reporting` e expandindo `integration` com RLS estrito (`ENABLE` + `FORCE ROW LEVEL SECURITY`) e FKs compostas tenant-aware:
   - `reporting.daily_operational_kpis`: projeção materializada diária por tenant (e opcional `client_company_id`) de viagens planejadas/concluídas/canceladas, passageiros embarcados/no-show, emergências SOS e veículos ativos.
   - `reporting.financial_kpi_snapshots`: projeção financeira (faturado, recebido, pendente, contestado em `numeric(19,4)` — nunca float).
   - `reporting.export_jobs`: pipeline assíncrono de exportação (`CSV`, `JSON`, `PDF_SUMMARY`, `TENANT_PORTABILITY`) com escopo obrigatório (`scope_client_company_id`), checksum SHA-256 e payload/referência controlada.
   - `integration.api_keys`: chaves da API Pública v1 com prefixo identificável, `key_hash` SHA-256 (jamais plaintext), escopos granulares, expiração e revogação auditada.
   - `integration.webhook_subscriptions` e `integration.webhook_deliveries` (`UNIQUE (tenant_id, subscription_id, event_id)`, assinatura HMAC-SHA256, `attempt_count`, `next_attempt_at`, status `PENDING` | `DELIVERED` | `RETRY_SCHEDULED` | `DEAD_LETTER`).
   - `integration.notification_intents`: registro padronizado de intenções de notificação derivadas de eventos críticos.
   - Seed RBAC (`reporting:read`, `reporting:refresh`, `reporting:export`, `integrations:apikey:manage`, `integrations:webhook:manage`, `portability:export`).
2. **Novo módulo `IntegrationsReportingModule` (`apps/api/src/modules/integrations-reporting/`)** registrado em `AppModule`:
   - `ReportingService`: refresca projeções materializadas em `reporting.*` sem consultas analíticas pesadas em tempo real nas rotas de dashboard, gera exportações CSV/JSON respeitando estritamente o gate `client_company_id` e produz pacotes de portabilidade completos do tenant com checksum SHA-256.
   - `PublicIntegrationsService`: emite/autentica/revoga API Keys (hash SHA-256 + `timingSafeEqual`), gerencia `webhook_subscriptions`, assina payloads de saída com HMAC-SHA256 (`X-Transport-Signature`), aplica entrega idempotente por `(subscription_id, event_id)` e agenda retry com backoff exponencial até `DEAD_LETTER`.
   - Controllers REST: `ReportingController` (`/reporting/...`), `PublicApiV1Controller` (`/public/v1/...`) e `WebhooksIntegrationsController` (`/integrations/...`).
3. **Testes Unitários e de Integração PostgreSQL com RLS Real**:
   - Validam projeções operacionais/financeiras, escopo multi-company nas exportações, portabilidade do tenant, autenticação/revogação de API Keys v1, assinatura HMAC + retry/backoff + idempotência de webhooks de saída e isolamento RLS Tenant A × Tenant B.

## Fora de Escopo (Fica para M14)
- Load tests, chaos/reconnect storm, DR restore drill e runbooks operacionais ficam no **Milestone M14 — Hardening / Pilot Readiness**.

## Documentos Arquiteturais Afetados
- `implementation-plan-plataforma-transporte.md` (Seção 18 — Milestone M13).
- `data-model-plataforma-transporte.md` (Seções 39, 40, 41 e `reporting`).
- `billing-plataforma-transporte.md` (Seção 41 — Reporting projections).
- Confirmado: nenhuma alteração silenciosa na arquitetura aprovada.
