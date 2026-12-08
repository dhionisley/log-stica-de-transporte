# Design: Analytics Projections, Scoped Exports, Public API v1 & Signed Outbound Webhooks (M13)

## Projeções de Reporting e Proteção do Banco Operacional
- Dashboards e a API pública v1 leem exclusivamente das tabelas de projeção `reporting.daily_operational_kpis` e `reporting.financial_kpi_snapshots`, atualizadas sob comando/worker controlado (`refreshProjections`), evitando varreduras analíticas ad-hoc em tabelas quentes de operação (`transport.trips`, `tracking.position_events`).
- Exportações CSV escapam corretamente aspas/quebras de linha e previnem CSV formula injection (`=`, `+`, `-`, `@` no início de células textuais).
- Exportações escopadas por `actingClientCompanyId` filtram rigorosamente todas as consultas por `client_company_id` e bloqueiam tentativas de exportar dados de outra empresa com `EXPORT_SCOPE_DENIED`.

## API Pública v1 e Webhooks Assinados com Retry
- `integration.api_keys` gera tokens no formato `tp_live_<prefix>_<randomHex>` e persiste apenas `key_prefix` + `sha256(fullKey)`. A validação compara hash com `timingSafeEqual`, rejeita chaves revogadas/expiradas e verifica o escopo exigido pelo endpoint.
- `IWebhookDispatcherPort` abstrai o transporte HTTP de saída (com `InMemoryWebhookDispatcherAdapter` determinístico em testes/dev e suporte a injeção de HTTP adapter em produção).
- Cada entrega é deduplicada por `UNIQUE (tenant_id, subscription_id, event_id)`, assinada com `HMAC-SHA256(secret, timestamp + "." + rawPayload)` e em caso de falha HTTP `5xx`/rede agenda `RETRY_SCHEDULED` com backoff exponencial (`30s * 2^(attempt-1)`), migrando para `DEAD_LETTER` após `maxAttempts` (padrão 5).
