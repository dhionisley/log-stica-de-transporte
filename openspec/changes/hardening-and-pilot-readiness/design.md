# Design: Hardening, Mandatory E2E Suite, Global RLS Audit & Pilot Readiness (M14)

## Rate Limiting com Prioridade de Segurança (Princípio 4 de `observability-dr.md`)
- `SlidingWindowRateLimiter` classifica buckets por classe de tráfego (`SOS_CRITICAL`, `OPERATIONAL`, `PUBLIC_API`, `REPORTING_EXPORT`).
- Tráfego `SOS_CRITICAL` possui cota dedicada e independente, garantindo que saturação de `REPORTING_EXPORT` ou `PUBLIC_API` jamais bloqueie ou atrase acionamentos de emergência SOS.

## Telemetria SLI Sem Alta Cardinalidade (Princípio 9 de `observability-dr.md`)
- `PilotTelemetryService` mantém contadores agregados e ring-buffer de latências por classe de operação (`operationName`, nunca `tenant_id` ou PII), expondo p50/p95/p99, contagem de erros, rate-limit triggers, falhas de webhook e acionamentos SOS via `GET /health/sli`.

## Auditoria Global de RLS no PostgreSQL
- A suíte `pilot-e2e-hardening.integration-spec.ts` consulta `pg_class` + `pg_namespace` + `information_schema.columns` após executar todas as 27 migrations em banco limpo: toda tabela que possui a coluna `tenant_id` (exceto catálogos puramente globais) deve obrigatoriamente ter `relrowsecurity = true` e `relforcerowsecurity = true` e pelo menos 1 policy em `pg_policies`.
