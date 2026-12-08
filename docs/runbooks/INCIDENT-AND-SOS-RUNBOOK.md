# Runbook Operacional — Resposta a Incidentes, Emergência SOS & Rollback

**Escopo:** Plataforma SaaS Multitenant de Transporte de Pessoas (Etapa 10 — Milestone M14)  
**Baseline:** `observability-dr-plataforma-transporte.md`

---

## 1. Classificação de Severidade
- **SEV-1 (Crítico / P0):** Indisponibilidade de acionamento SOS, vazamento cross-tenant, indisponibilidade total do banco PostgreSQL/PostGIS ou perda de integridade financeira. Resposta imediata (< 5 min).
- **SEV-2 (Alto / P1):** Falha no sync mobile offline, queda do Realtime Gateway/CCO, atraso crítico no worker Outbox ou falha de emissão fiscal/webhooks de pagamento.
- **SEV-3 (Médio / P2):** Degradação de projeções de `reporting.*`, exportações CSV lentas ou indisponibilidade de map provider externo (mitigado pelo `HaversineRoutingProviderAdapter`).

## 2. Prioridade de Tráfego e Proteção SOS
1. Confirmar `GET /health/live` (HTTP 200), `GET /health/ready` (PostgreSQL + Redis `up`) e `GET /health/sli` (taxa de erro, latência p95/p99 e contadores `sosTriggersTotal` / `rateLimitTriggeredTotal`).
2. Sob **Reconnect Storm** (ex.: reconexão simultânea de frota após queda de 4G):
   - O `SlidingWindowRateLimiter` isola `SOS_CRITICAL` em bucket exclusivo (nunca afetado por `REPORTING_EXPORT` ou `PUBLIC_API`).
   - Se necessário, pausar refresh de projeções analíticas (`reporting.*`) e exportações pesadas antes de tocar em tráfego operacional ou SOS.
   - Os apps mobile permanecem em modo offline-first enfileirando comandos com `client_event_id` idempotente até a estabilização.

## 3. Matriz de Degradação por Dependência Externa
| Dependência | Comportamento Esperado | Ação Operacional |
|---|---|---|
| **Map Provider** | Fallback para `HaversineRoutingProviderAdapter` + flag `unknownTraffic: true` em `data_quality` | Operação continua normalmente; monitorar precisão de ETA |
| **Provedor Fiscal NFS-e** | Documento persiste `TIMEOUT_UNKNOWN`; retry SEMPRE consulta `getStatus(externalReference)` antes de re-emitir | Nunca forçar nova chave de idempotência; reconciliar via endpoint de emissão |
| **Gateway Pagamentos (PIX/Boleto)** | Cobrança fica `PENDING`; webhooks atrasados são deduplicados por `provider_event_id` | Conciliação manual auditada disponível via `POST /billing/payments/:id/reconcile-manual` |
| **Redis** | `health/ready` retorna HTTP 503; persistência transacional PostgreSQL e Outbox preservados | Restabelecer Redis; sessões/cache reconstróem automaticamente |

## 4. Procedimento de Rollback de Deploy
1. Todas as migrations (`0001`–`0027`) seguem estratégia **expand-first** (compatíveis com a versão anterior da aplicação).
2. Em caso de regressão após release:
   - Reverter a imagem OCI/tag da API (`apps/api`) para o commit anterior estável em `main`;
   - **Nunca** executar `DROP TABLE` ou rollback destrutivo de schema em produção sem snapshot verificado;
   - Conferir `platform.schema_migrations` (checksums SHA-256) e validar `GET /health/ready` + `GET /health/sli`.
