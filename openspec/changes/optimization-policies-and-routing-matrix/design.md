# Design: Optimization Policies, Travel-Time Matrix & Run Provenance (M10.1)

## Arquitetura e Regras de Dependência
- O domínio em `apps/api/src/modules/planning/domain/` permanece 100% puro (sem dependências de NestJS, `pg` ou SDKs externos).
- `IRoutingProviderPort` abstrai cálculo de distância/duração e matriz origem × destino (OPT-08). O adaptador padrão `HaversineRoutingProviderAdapter` calcula distâncias geodésicas determinísticas (fator de sinuosidade rodoviária configurável e velocidade média urbana configurável) e marca `trafficContext = 'ESTIMATED_GEODESIC'` para transparência em `data_quality`.

## Modelo de Dados e Isolamento Multitenant
- Todas as novas tabelas (`transport.optimization_policies`, `transport.travel_time_matrices`, `transport.optimization_runs`) residem no schema `transport`, possuem `tenant_id NOT NULL`, `UNIQUE (tenant_id, id)`, `ENABLE ROW LEVEL SECURITY` e `FORCE ROW LEVEL SECURITY` com política `app.tenant_id`.
- `transport.optimization_policies` possui `UNIQUE (tenant_id, policy_name, policy_version)` e índice parcial único `WHERE is_active = true` por `(tenant_id, policy_name)` para garantir uma única versão ativa por nome de política no tenant.
- `transport.optimization_policies` valida invariantes de domínio:
  - Todos os pesos da função objetivo (`delay`, `distance`, `vehicle`, `deadhead`, `change`, `futureRisk`, `wait`, `occupancyGain`) são finitos e `>= 0`.
  - `stabilityPenalties` segue ordem não-decrescente de proteção operacional: `PLANNED <= CONFIRMED <= DISPATCHED <= IN_PROGRESS` (OPT-04 / Seção 18).
- `transport.travel_time_matrices` armazena hash SHA-256 determinístico dos pontos ordenados + provider + contexto de tráfego (`origin_dest_hash`), `generated_at` e `expires_at`, permitindo reutilização em cache e detecção explícita de `matrixStale: true` em `data_quality`.

## Observabilidade, Auditoria e Testes
- Criação e ativação de política de otimização registram evento em `integration.outbox_events` (`OptimizationPolicyCreated`, `OptimizationPolicyActivated`) e registro imutável em `audit.audit_records` na mesma transação tenant-scoped.
- Testes unitários cobrem validação de pesos, monotonicidade de `stabilityPenalties`, determinismo do hash de `TravelTimeMatrix`, expiração/staleness e cálculo geodésico do `HaversineRoutingProviderAdapter`.
- Testes de integração PostgreSQL com `createRlsAppPool` (`NOSUPERUSER NOBYPASSRLS`) verificam versionamento de políticas, exclusividade da política ativa, persistência/cache de matriz de tempo, integridade de FKs compostas e isolamento estrito entre Tenant A e Tenant B.
