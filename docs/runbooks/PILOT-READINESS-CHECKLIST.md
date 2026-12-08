# Checklist de Pilot Readiness — Go / No-Go (Milestone M14)

## 1. Isolamento Multitenant & Segurança
- [x] Auditoria global de RLS em 100% das tabelas com `tenant_id` (`ENABLE` + `FORCE ROW LEVEL SECURITY` + policy `app.tenant_id`), validada continuamente no CI via `pilot-e2e-hardening.integration-spec.ts`.
- [x] Todos os testes de integração executam com role não-privilegiada `transport_app` (`NOSUPERUSER NOBYPASSRLS`).
- [x] Webhooks de pagamento e webhooks de saída assinados com HMAC-SHA256 (`timingSafeEqual`) e deduplicados idempotentemente.
- [x] Chaves de API Pública v1 armazenadas exclusivamente como hash SHA-256, com escopos e revogação auditada.
- [x] Zero segredos vazados (`gitleaks`), zero vulnerabilidades High/Critical (`pnpm audit`), análise estática `CodeQL` verde.

## 2. Confiabilidade, SOS & Offline-First
- [x] Transactional Outbox + Inbox/Idempotência validados sob concorrência e rollback.
- [x] Protocolo Mobile Offline Sync (`POST /mobile/sync`) com deduplicação por `client_event_id`, detecção de eventos tardios e anomalias de relógio.
- [x] Teste de burst concorrente de 20 acionamentos SOS (10 únicos + 10 replays) verde em CI, garantindo snapshot imutável de passageiros e alertas `CRITICAL` no CCO.
- [x] `SlidingWindowRateLimiter` isolando `SOS_CRITICAL` de workloads analíticos/API pública.

## 3. Otimização, Billing, Fiscal & Reporting
- [x] Motor de Otimização (OPT-01..OPT-10) com hard constraints, capacidade por segmento, penalidade de estabilidade, human-in-the-loop (`STALE`) e reprodutibilidade por snapshot.
- [x] Contratos versionados imutáveis, DSL declarativa controlada e aritmética exata em `BigInt` (`MoneyDecimal`, zero float).
- [x] Recuperação segura de timeout fiscal NFS-e (`getStatus` antes de retry — zero emissão duplicada).
- [x] Projeções materializadas `reporting.*`, exportações CSV anti-formula-injection escopadas por empresa e pacote de portabilidade LGPD por tenant.

## 4. Observabilidade & DR
- [x] Logs JSON estruturados com redaction de PII, correlação `X-Request-Id` + OpenTelemetry `trace_id`.
- [x] Endpoints `GET /health/live`, `GET /health/ready` (PostgreSQL + Redis) e `GET /health/sli` (percentis p50/p95/p99 e contadores sem alta cardinalidade de `tenant_id`).
- [x] Runbooks operacionais publicados (`INCIDENT-AND-SOS-RUNBOOK.md`, `DR-BACKUP-RESTORE-RUNBOOK.md`) e Restore Drill validado em banco limpo (`0001`–`0027`).
