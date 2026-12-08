# Etapa 10 — Bootstrap Status

## Presente no bootstrap
- monorepo/workspace skeleton;
- NestJS API bootstrap;
- health/live e health/ready básicos, ainda sem dependências reais no readiness;
- PostgreSQL/PostGIS local;
- Redis local;
- schemas foundation;
- Tenant table;
- IAM user skeleton;
- tenant-scoped RLS policies;
- Audit append-only table;
- Transactional Outbox;
- Inbox/dedup foundation;
- tenant transaction helper using transaction-local `app.tenant_id`;
- CI skeleton;
- OpenSpec 1.15.0 inicializado para Codex;
- optimization service boundary;
- mobile/web placeholders.

## Verificado em 2026-11-10

- repositório materializado e Git inicializado na branch `main`;
- dependências instaladas com pnpm 10 e lockfile gerado;
- build NestJS/TypeScript concluído;
- 2 suítes e 4 testes unitários de health e tenant transaction aprovados;
- API iniciada localmente e endpoints `health/live` e `health/ready` consultados com sucesso;
- arquitetura e restrições registradas no OpenSpec.

## Verificado em 2026-11-11

- Docker Desktop 4.99.0, WSL 2.7.14 e Docker Engine 29.9.3 operacionais;
- PostgreSQL/PostGIS e Redis iniciados pelo Docker Compose;
- PostgreSQL reportou `healthy` e Redis respondeu `PONG`;
- migration `0001_foundation.sql` aplicada em banco limpo;
- extensões PostGIS e pgcrypto, schemas, tabelas, policies e índices criados;
- teste RLS executado com a role não proprietária `transport_rls_test`;
- Tenant A não conseguiu visualizar o usuário pertencente ao Tenant B.

## Runtime readiness M0

- configuração obrigatória validada com Zod antes da inicialização;
- providers compartilhados para PostgreSQL e Redis com shutdown controlado;
- `health/live` permanece independente das dependências;
- `health/ready` consulta PostgreSQL e Redis em paralelo;
- readiness responde HTTP 200 quando ambas estão disponíveis e HTTP 503 quando qualquer uma falha;
- payload informa apenas `up`/`down`, sem expor mensagens ou credenciais dos drivers.
- build NestJS agora usa `tsconfig.build.json`, exclui testes e limpa `dist` para impedir execução de artefatos antigos;
- verificação integrada confirmou a sequência readiness 200 → 503 com Redis indisponível → 200 após restauração.

## Transactional Outbox + Inbox M0

- contrato interno de evento versionado sem dependência de framework;
- append Outbox recebe o mesmo `PoolClient` da transação de domínio;
- claim de pendências usa ordenação e `FOR UPDATE SKIP LOCKED`;
- marcação de publicação altera somente evento ainda pendente;
- Inbox deduplica por tenant, consumer e message ID e devolve o resultado anterior;
- falha do consumer reverte claim e efeito na mesma transação;
- suíte Jest de integração separada dos testes unitários;
- 8 testes de integração PostgreSQL aprovados, incluindo commit, rollback, concorrência, repetição e isolamento Outbox/Inbox entre tenants.

## Deliberadamente ainda não implementado
- Identity Provider/auth final;
- MFA;
- permission profiles;
- production-ready DB role provisioning;
- Drizzle schemas/repositories;
- BullMQ workers;
- OpenTelemetry exporter/backend;
- Next.js app bootstrap;
- Flutter projects;
- production IaC/cloud.

Esses itens são os próximos incrementos de M0/M1; não devem ser considerados prontos apenas porque os diretórios existem.

## Request observability M0

- AsyncLocalStorage encapsulado em provider global, com isolamento verificado em requisicoes concorrentes;
- middleware preserva X-Request-Id valido, substitui invalido por UUID e devolve o header;
- trace ID so e registrado quando existe span ativo (sem SDK, o campo e omitido);
- logger JSON estruturado integrado ao NestJS, com redaction recursiva e protecao contra referencias circulares;
- 5 suites e 18 testes unitarios aprovados; integracao PostgreSQL e verificacao HTTP local pendentes de acesso ao Docker/rede no ambiente do agente.

- verificado em 2026-11-12: 8 testes de integracao PostgreSQL aprovados sem regressao; endpoint local preservou X-Request-Id valido (abc-123) e gerou UUID para valor invalido.

## CI quality gates M0

- CI separado em jobs quality (lint, build, unit), integration (PostGIS + Redis, migration em banco limpo, integracao) e security (pnpm audit, gitleaks, CodeQL);
- instalacao com --frozen-lockfile e versao do pnpm vinda de packageManager;
- ESLint 9 + typescript-eslint adicionados como devDependencies de apps/api; lint sem erros;
- verificado localmente em 2026-11-12: lint, build, 18 testes unitarios, 8 de integracao e pnpm audit (sem severidade alta/critica; 1 baixa e 5 moderadas);
- pendente: execucao do CI remoto no GitHub (gitleaks e CodeQL so rodam la) e scan de container/IaC, fora do escopo ate existir Dockerfile/IaC.

- CI remoto verificado em 2026-11-12 no GitHub Actions (commit 0911a18): quality, integration (migration em banco limpo + 8 testes) e security (audit, gitleaks sem vazamentos, CodeQL) aprovados;
- avisos nao bloqueantes: Node 20 nas actions, codeql-action@v3 sera descontinuado em dez/2026 e migracao do ubuntu-latest.

## Database migrations runner M0

- runner portavel em Node.js (sem dependencia de psql no host) implementado em apps/api/src/tooling;
- controle por tabela platform.schema_migrations com checksum SHA-256 e advisory lock exclusivo;
- suporte a adocao automatica de schemas legados (0001 adotada com sucesso no banco local);
- rollback e protecao contra migrations corrompidas comprovados por testes de integracao;
- script db:migrate e job de integracao do CI atualizados para usar o novo runner;
- 6 suites e 28 testes unitarios + 2 suites e 13 testes de integracao aprovados.

- CI remoto verificado em 2026-11-12 no GitHub Actions (commit 635dc83): quality, integration (migrations via novo runner + 13 testes de integracao) e security todos aprovados (success).

## Tracing baseline M0

- TracerProvider OpenTelemetry inicializado no modulo de observabilidade com Resource de servico configuravel;
- propagador global W3C Trace Context (traceparent) habilitado;
- RequestContextMiddleware inicia span ativo para cada requisicao HTTP e o encerra no fechamento da conexao;
- correlacao completa: trace_id do span ativo e injetado no RequestContextService e emitido nos logs estruturados;
- 7 suites e 35 testes unitarios aprovados sem dependencias remotas mandatorias.

- CI remoto verificado em 2026-11-13 no GitHub Actions (commit 4252389): quality (lint, build, 35 testes unitarios), integration (novo runner de migrations em banco limpo, 13 testes de integracao) e security (SCA, gitleaks, CodeQL) todos aprovados (success).

## Web e Mobile Skeletons M0

- aplicacao Web (apps/web) materializada com Next.js 15, React 19, TypeScript e Tailwind CSS integrada ao workspace pnpm;
- casca navegavel da Central de Operacoes (Sidebar, Header e painel modular) implementada como base arquitetural para M6;
- projetos mobile Flutter canônicos criados em apps/driver-mobile e apps/passenger-mobile (pubspec.yaml, analysis_options.yaml e lib/main.dart);
- build:web e lint:web validados com sucesso e integrados ao job quality do CI;
- API NestJS permanece 100% integra com 35 testes unitarios aprovados sem regressoes.

- CI remoto verificado em 2026-11-13 no GitHub Actions (commit e6a062a): quality (lint:api, lint:web, build:api, build:web, 35 testes unitarios), integration (novo runner de migrations em banco limpo, 13 testes de integracao) e security (SCA sem vulnerabilidades altas/criticas, gitleaks, CodeQL) todos aprovados (success).

## Tenant Lifecycle & Control Plane (M1 Incremento 1)

- migration 0002_tenant_lifecycle.sql adicionada com platform.tenant_settings e platform.tenant_branding com RLS;
- agregado Tenant implementado com maquina de estados (PROVISIONED -> ACTIVE -> SUSPENDED -> TERMINATED);
- TenantManagementService orquestra ciclo de vida com emissao de eventos no Outbox e auditoria imutavel em transacao unica;
- endpoints REST em TenantController protegidos e validados com esquemas Zod;
- 8 suites e 44 testes unitarios + 3 suites de integracao com PostgreSQL e Redis.

- CI remoto verificado em 2026-11-13 no GitHub Actions: quality (lint:api, lint:web, build:api, build:web, 44 testes unitarios), integration (runner de migrations com 0001 e 0002 em banco limpo, testes de integracao de ciclo de vida e mensageria confiavel) e security (SCA, gitleaks, CodeQL) todos aprovados (success).

## IAM Identity & RBAC (M1 Incremento 2)

- migration 0003_iam_rbac.sql adicionada com catalogo global iam.permissions, enriquecimento de iam.users e tabelas tenant-scoped iam.permission_profiles, iam.permission_profile_permissions e iam.user_profile_assignments com RLS;
- chaves estrangeiras compostas tenant-aware (tenant_id, profile_id) e (tenant_id, user_id) garantindo integridade contra associacoes cross-tenant;
- agregados User, PermissionProfile e UserProfileAssignment implementados no modulo IAM com invariantes de dominio;
- IamManagementService e AuthorizationService orquestram ciclo de vida de usuarios, perfis e resolucao contextual de permissoes com atomicidade de Transactional Outbox e auditoria append-only;
- endpoints REST em IamController com validacao rigorosa via esquemas Zod;
- 9 suites e 54 testes unitarios locais aprovados (+10 novos testes de dominio IAM) + nova suite de testes de integracao PostgreSQL em iam-rbac.integration-spec.ts;
- build:api, build:web, lint:api e lint:web concluidos com 0 erros;
- CI remoto verificado em 2026-11-16 no GitHub Actions (commit 4fa3b1f, Run 17 / Run ID 43955393903): quality (lint:api, lint:web, build:api, build:web, 54 testes unitarios), integration (runner de migrations com 0001, 0002 e 0003 em banco limpo, 4 suites de testes de integracao) e security (SCA sem vulnerabilidades altas/criticas, gitleaks, CodeQL) todos aprovados (success).

## IAM Authentication, Sessions & MFA (M1 Incremento 3)

- migration 0004_iam_auth_sessions.sql adicionada com iam.user_credentials, iam.sessions e iam.mfa_methods protegidas por RLS e chaves estrangeiras tenant-aware (tenant_id, user_id);
- hashing de senhas implementado com scrypt e salt criptografico individual por credencial com proteção de bloqueio temporario (lockout apos 5 falhas consecutivas);
- segredos de segundo fator protegidos em repouso com cifragem AES-256-GCM;
- motor TOTP nativo (RFC 6238) com HMAC-SHA1, 6 digitos, janela de tolerancia de 30s (+-1 step) e gerador de codigos de backup unicos com hash SHA-256;
- gestao de sessoes revogaveis em duas camadas: persistencia em iam.sessions (PostgreSQL com RLS) e cache de validacao sub-milissegundo em Redis (iam:session:<id>);
- rotatividade de refresh token com deteccao e revogacao imediata de toda a arvore de sessoes em caso de tentativa de reuso malicioso;
- desafio obrigatorio de MFA para usuarios com flag mfa_required e perfis administrativos/supervisores;
- JwtAuthGuard tenant-aware com suporte a @Public(), validacao de assinatura e revogacao de sessao no Redis e injecao de tenantId no RequestContextService;
- AuthController com endpoints REST (/login, /mfa/verify, /refresh, /logout, /mfa/setup, /mfa/activate, /users/:id/password) validados com Zod;
- 10 suites e 66 testes unitarios locais aprovados (+12 novos testes em iam-auth.spec.ts) e suite completa de testes de integracao em iam-auth.integration-spec.ts;
- build:api, build:web, lint:api e lint:web validados com sucesso;
- CI remoto verificado em 2026-11-18 no GitHub Actions (commit 4690345, Run 21 / Run ID 44325931365): quality (lint:api, lint:web, build:api, build:web, 66 testes unitarios), integration (runner de migrations com 0001, 0002, 0003 e 0004 em banco limpo, 5 suites de testes de integracao) e security (SCA com pnpm audit zero falhas, gitleaks, CodeQL) todos aprovados (success).

## Plans, Entitlements & Subscriptions (M1 Incremento 4)

- migration 0005_plans_and_entitlements.sql adicionada com catalogo global platform.plans, platform.plan_features e assinaturas tenant-scoped platform.subscriptions com RLS habilitado e chaves estrangeiras compostas;
- seeds dos planos padrao (STARTER, PROFESSIONAL, ENTERPRISE) com limites quantitativos e feature flags operacionais;
- agregados Plan, PlanFeature e Subscription modelados com maquina de estados e invariantes de negocio;
- EntitlementService com resolucao de direitos em tempo de execucao, padrao de sobreposicao (overlay de custom_limits) e cache no Redis (platform:entitlements:<tenant_id>);
- SubscriptionManagementService orquestrando criacao, atualizacao de limites customizados e troca de plano com eventos no Transactional Outbox (SubscriptionCreated, PlanChanged, CustomLimitsUpdated) e auditoria imutavel;
- EntitlementGuard e decorator @RequireFeature integrados para protecao declarativa de endpoints na API;
- PlanController e SubscriptionController com endpoints REST protegidos e validados com esquemas Zod;
- 11 suites e 75 testes unitarios locais aprovados (+9 novos testes em plans-entitlements.spec.ts) e suite de testes de integracao em plans-entitlements.integration-spec.ts;
- build:api, build:web, lint:api e lint:web validados com 0 erros;
- CI remoto verificado em 2026-11-18 no GitHub Actions (commit aaff829, Run 25 / Run ID 44345872282): quality (lint:api, lint:web, build:api, build:web, 75 testes unitarios), integration (runner de migrations com 0001, 0002, 0003, 0004 e 0005 em banco limpo, 6 suites de testes de integracao) e security (SCA com pnpm audit zero falhas, gitleaks, CodeQL) todos aprovados (success).
- Milestone M1 (SaaS Control Plane + IAM) 100% concluído.

## Client Companies Master Data (M2 Incremento 1)

- migration 0006_crm_client_companies.sql adicionada com schema crm, tabelas crm.client_companies e crm.company_users com RLS estrito habilitado e chaves compostas tenant-aware (tenant_id, id);
- constraint de unicidade composta (tenant_id, tax_id) garantindo unicidade de CNPJ por tenant, permitindo atendimento multilocatário da mesma empresa em locatários distintos;
- agregado ClientCompany implementado com máquina de estados (ACTIVE, INACTIVE, BLOCKED), validação estrita de dígito verificador de CNPJ (Receita Federal) e Value Objects para billing_address e contacts;
- PostgresClientCompanyRepository e ClientCompanyManagementService orquestrando persistência com concorrência otimista (version), publicação atômica no Transactional Outbox (ClientCompanyCreated, ClientCompanyUpdated, ClientCompanyStatusChanged) e auditoria imutável em audit.audit_records;
- ClientCompanyController expondo endpoints REST validados com Zod (/clients, /clients/:id, /clients/:id/status);
- 12 suítes e 85 testes unitários locais aprovados (+10 novos testes em client-companies.spec.ts) e suíte completa de integração PostgreSQL em client-companies.integration-spec.ts;
- build:api, build:web, lint:api e lint:web validados com 0 erros;
- CI remoto verificado em 2026-11-19 no GitHub Actions (commit 1839567, Run 27 / Run ID 44599423665): quality (lint:api, lint:web, build:api, build:web, 85 testes unitarios), integration (runner de migrations com 0001 a 0006 em banco limpo, 7 suítes de testes de integração) e security (SCA, gitleaks, CodeQL) todos aprovados (success).

## People & Workforce Master Data (M2 Incremento 2)

- migration 0007_workforce_people_and_employment.sql adicionada com schema workforce e tabelas workforce.people, workforce.employees, workforce.company_employments e workforce.provisional_transport_authorizations com RLS estrito e chaves compostas tenant-aware;
- agregado Person com validação matemática estrita de dígitos verificadores de CPF (Receita Federal) e unicidade por tenant;
- agregado Employee com controle de estado de conta (LINKED/UNLINKED) e ciclo de vida (ACTIVE, INACTIVE, SUSPENDED com justificativa mandatória);
- entidade CompanyEmployment suportando colaboradores com múltiplos vínculos simultâneos em empresas clientes contratantes distintas, com validação de vigência temporal (valid_from/valid_to) e gate de privacidade restrito (uma empresa cliente nunca visualiza vínculos de outra empresa);
- entidade ProvisionalTransportAuthorization gerenciando autorizações temporárias de passageiro com período de vigência e auditoria de concessão/revogação;
- PostgresWorkforceRepository e WorkforceManagementService orquestrando concorrência otimista (version), publicação confiável no Transactional Outbox (PersonCreated, PersonUpdated, EmployeeCreated, EmployeeStatusChanged, CompanyEmploymentCreated, CompanyEmploymentTerminated, ProvisionalAuthorizationGranted, ProvisionalAuthorizationRevoked) e auditoria append-only em audit.audit_records;
- WorkforceController expondo endpoints REST validados com Zod (/workforce/people, /workforce/employees, /workforce/employments, /workforce/provisional-authorizations);
- 13 suítes e 101 testes unitários locais aprovados (+16 novos testes em workforce.spec.ts) e suíte completa de integração PostgreSQL em workforce.integration-spec.ts;
- build:api, build:web, lint:api e lint:web validados com 0 erros;
- CI remoto verificado em 2026-11-19 no GitHub Actions (commit 983fa26, Run 29 / Run ID 44611840495): quality (lint:api, lint:web, build:api, build:web, 101 testes unitarios), integration (runner de migrations com 0001 a 0007 em banco limpo, 8 suítes de testes de integração) e security (SCA, gitleaks, CodeQL) todos aprovados (success).

## Fleet Vehicles, Drivers & Eligibility Gate (M2 Incremento 3)

- migration 0008_fleet_and_driver_eligibility.sql adicionada com schemas fleet e workforce, implementando tabelas fleet.vehicles, fleet.vehicle_documents, workforce.drivers, workforce.driver_documents e workforce.driver_eligibilities com RLS estrito e chaves compostas tenant-aware;
- recomendação V1 da Seção 28 do Modelo de Dados cumprida: tabelas físicas separadas para documentos de veículos e motoristas em vez de tabelas polimórficas, garantindo integridade referencial forte;
- agregado Vehicle com placa normalizada única por tenant (plate_normalized), categorias (CAR, VAN, MINIBUS, BUS), capacidade física de assentos, recursos de acessibilidade e ciclo de vida operacional (AVAILABLE, IN_MAINTENANCE, OUT_OF_SERVICE);
- agregado Driver qualificado a partir de Person, com controle de número e categoria de CNH (A, B, C, D, E e combinações), validade da habilitação e ciclo de vida (ACTIVE, INACTIVE, SUSPENDED com motivo auditado);
- motor de domínio EligibilityService com matriz estrita de compatibilidade de CNH versus classe de veículo, verificação de expiração temporal de CNH e documentos regulatórios (CRLV, seguro, toxicológico), e bloqueio categorizado de recursos inaptos (gate mandatório de inelegibilidade do M2);
- PostgresVehicleRepository e expansão de PostgresWorkforceRepository com concorrência otimista (version), publicação confiável no Transactional Outbox (VehicleCreated, VehicleUpdated, VehicleOperationalStatusChanged, VehicleDocumentAttached, DriverCreated, DriverUpdated, DriverSuspended, DriverReactivated, DriverDocumentAttached) e auditoria append-only em audit.audit_records;
- FleetModule e controllers REST VehicleController e rotas em WorkforceController expondo endpoints validados com Zod;
- 15 suítes e 118 testes unitários locais aprovados (+17 novos testes em fleet.spec.ts e driver.spec.ts) e suíte de integração PostgreSQL em fleet.integration-spec.ts;
- build:api, build:web, lint:api e lint:web validados com 0 erros;
- CI remoto verificado em 2026-11-21 no GitHub Actions (commit ed48c35): quality (lint:api, lint:web, build:api, build:web, 118 testes unitários), integration (runner de migrations com 0001 a 0008 em banco limpo, 9 suítes de testes de integração) e security (SCA com pnpm audit zero falhas, gitleaks, CodeQL) todos aprovados (success).

## Operational Locations & Geofences (M2 Incremento 4 — Fechamento do Milestone M2)

- migration 0009_service_locations_and_geofences.sql adicionada com schema service e tabela service.service_locations com suporte espacial nativo PostGIS (geography(Point, 4326) e geography(Polygon, 4326)), RLS estrito e chaves compostas tenant-aware;
- índices espaciais GIST em point e geofence para alta performance em buscas de proximidade (ST_DWithin) e contenção;
- agregado ServiceLocation com Value Objects GeoPoint (validação rigorosa de coordenadas WGS 84: latitude [-90, 90], longitude [-180, 180]) e GeofencePolygon (anéis fechados com pelo menos 4 vértices);
- tipos de locais suportados (CLIENT_SITE, OPERATIONAL_BASE, STOP_POINT, PASSENGER_PICKUP) com vínculo opcional a empresas clientes (client_company_id) isolado por tenant;
- algoritmo espacial de avaliação de presença em geofence híbrido (ray-casting para polígonos, distância geodésica Haversine para raios circulares);
- PostgresLocationRepository e LocationManagementService orquestrando persistência com concorrência otimista (version), publicação atômica no Transactional Outbox (LocationCreated, LocationUpdated, LocationGeofenceUpdated) e auditoria imutável em audit.audit_records;
- LocationModule e LocationController expondo endpoints REST validados com Zod (/locations, /locations/nearby, /locations/:id, /locations/:id/geofence, /locations/:id/evaluate-point);
- 16 suítes e 127 testes unitários locais aprovados (+9 novos testes em locations.spec.ts) e suíte completa de integração PostgreSQL com PostGIS em locations.integration-spec.ts;
- build:api, build:web, lint:api e lint:web validados com 0 erros;
- CI remoto verificado em 2026-11-21 no GitHub Actions (commit a0baa99): quality (lint:api, lint:web, build:api, build:web, 127 testes unitários), integration (runner de migrations com 0001 a 0009 em banco limpo, 10 suítes de testes de integração) e security (SCA com pnpm audit zero falhas, gitleaks, CodeQL) todos aprovados com 100% de sucesso;
- Milestone M2 (Operational Master Data) 100% concluído e arquivado.

## Work Services & Scheduling (M3 Incremento 1)

- migration 0010_service_work_services_and_scheduling.sql adicionada com tabelas service.work_services, service.service_acceptances e service.withdrawal_requests protegidas por RLS estrito (app.tenant_id), FKs compostas tenant-aware e permissões RBAC seed (services:read, services:write, services:admin, services:accept);
- agregado WorkService modelado com máquina de estados (OFFERED, ACCEPTED, REFUSED, EXPIRED, CANCELLED, COMPLETED), validação de datas futuras, janela temporal e expiração automática após acceptance_deadline;
- entidades ServiceAcceptance (histórico append-only de aceite/recusa com justificativa obrigatória em recusa) e WithdrawalRequest (workflow auditado de solicitação e aprovação/rejeição de desistência que cancela o serviço ao ser aprovado);
- motor de domínio SchedulingConflictDetector validando sobreposição de horários (TIME_OVERLAP) e intervalo mínimo de deslocamento entre locais distintos (INSUFFICIENT_TRAVEL_TIME, 60 min padrão), com suporte a override administrativo auditado;
- gate de privacidade multi-company aplicado nas consultas de repositório e serviço: empresas clientes nunca visualizam escalas de colaboradores prestadas a outros contratantes;
- PostgresWorkServiceRepository e WorkServiceManagementService com concorrência otimista (version), publicação atômica no Transactional Outbox (WorkServiceOffered, WorkServiceAccepted, WorkServiceRefused, WorkServiceWithdrawalRequested, WorkServiceWithdrawalApproved, WorkServiceWithdrawalRejected) e auditoria imutável em audit.audit_records;
- WorkServicesModule e WorkServiceController expondo endpoints REST validados com Zod (/work-services, /work-services/:id, /accept, /refuse, /acceptances, /withdrawals, /withdrawals/:withdrawalId/review);
- override de segurança cross-spawn ^7.1.0 aplicado em package.json para remediar GHSA-ghv9-86vm-4v8m;
- 17 suítes e 137 testes unitários locais aprovados (+10 novos testes em work-services.spec.ts) e suíte de integração PostgreSQL em work-services.integration-spec.ts;
- build:api, build:web, lint:api e lint:web validados com 0 erros;
- CI remoto verificado em 2026-12-02 no GitHub Actions (commit b01ab43): quality (lint:api, lint:web, build:api, build:web, 137 testes unitários), integration (runner de migrations com 0001 a 0010 em banco limpo, 11 suítes de testes de integração) e security (SCA com pnpm audit zero falhas high/critical, gitleaks, CodeQL) todos aprovados com 100% de sucesso.

## Transport Requests & Immutable Versioning (M3 Incremento 2 — Fechamento do Milestone M3)

- migration 0011_transport_requests_and_versioning.sql adicionada com schema transport e tabelas transport.transport_requests, transport.transport_request_versions, transport.requested_passengers e transport.request_version_changes protegidas por RLS estrito (app.tenant_id), FKs compostas tenant-aware e permissões RBAC seed (transport_requests:read, transport_requests:write, transport_requests:review, transport_requests:admin);
- agregado TransportRequest modelado conforme máquina de estados oficial (DRAFT, SUBMITTED, CONFIRMED, REJECTED, CANCELLED), vedando retorno de CONFIRMED para SUBMITTED e proibindo PATCH genérico para alterações materiais;
- entidade imutável TransportRequestVersion com payload_snapshot e lista de passageiros (RequestedPassenger), incrementando current_version_no a cada revisão (POST /transport-requests/:id/revisions);
- motor de domínio RequestVersionDiffCalculator computando e persistindo automaticamente o diff estruturado campo a campo (horários, locais e passageiros) em transport.request_version_changes;
- proteção mandatória de review invalidation: confirm e reject exigem expectedVersionNo igual a current_version_no sob lock otimista (version), bloqueando aprovações de versões obsoletas com HTTP 409 (STALE_REQUEST_VERSION);
- gate de privacidade multi-company garantindo que representantes de empresa cliente acessem e operem exclusivamente solicitações da própria client_company_id;
- PostgresTransportRequestRepository e TransportRequestManagementService com publicação atômica no Transactional Outbox (TransportRequestCreated, TransportRequestSubmitted, TransportRequestRevised, TransportRequestConfirmed, TransportRequestRejected, TransportRequestCancelled) e auditoria imutável em audit.audit_records;
- TransportRequestsModule e TransportRequestController expondo endpoints REST validados com Zod (/transport-requests, /:id/revisions, /:id/submit, /:id/confirm, /:id/reject, /:id/cancel, /:id/versions, /:id/versions/:versionNo/diff);
- 18 suítes e 144 testes unitários locais aprovados (+7 novos testes em transport-requests.spec.ts) e suíte completa de integração PostgreSQL em transport-requests.integration-spec.ts;
- build:api, build:web, lint:api e lint:web validados com 0 erros;
- CI remoto verificado em 2026-12-02 no GitHub Actions (commit 8e54ee2): quality (lint:api, lint:web, build:api, build:web, 144 testes unitários), integration (runner de migrations com 0001 a 0011 em banco limpo, 12 suítes de testes de integração) e security (SCA com pnpm audit zero falhas high/critical, gitleaks, CodeQL) todos aprovados com 100% de sucesso;
- Milestone M3 (Services + Transport Requests) 100% concluído e arquivado.

## Trip Core, Segment Capacity & ConfirmTrip Guards (M4 Incremento 1)

- migration 0012_transport_trips_and_capacity.sql adicionada com tabelas transport.trips, transport.trip_stops (PostGIS geography(Point, 4326) + índice GIST), transport.trip_passengers, transport.driver_assignments, transport.vehicle_assignments e transport.trip_segment_capacity protegidas por RLS (app.tenant_id), FKs compostas tenant+trip aware e permissões RBAC seed (trips:read, trips:write, trips:confirm, trips:dispatch, trips:admin);
- agregado Trip e entidades TripStop, TripPassenger, DriverAssignment e VehicleAssignment modelados conforme máquinas de estados oficiais (DRAFT -> PLANNED -> CONFIRMED -> IN_PROGRESS -> COMPLETED / CANCELLED / TERMINATED; PENDING -> APPROACHING -> ARRIVED -> COMPLETED / SKIPPED);
- alocações temporais append-only em driver_assignments e vehicle_assignments preservando snapshots de elegibilidade e capacidade física e encerrando intervalos anteriores com effective_to + REPLACED em substituições;
- motor de domínio SegmentCapacityCalculator calculando ocupação planejada e confirmada em cada segmento consecutivo [stop_i -> stop_{i+1}] considerando renovação de assentos em paradas intermediárias e seat_units por passageiro;
- ConfirmTrip guards completos integrados ao EligibilityService do M2, bloqueando confirmação de viagens com recursos ausentes, motorista/veículo inelegível ou CNH incompatível (RESOURCE_INELIGIBLE), superlotação por segmento (SEGMENT_CAPACITY_EXCEEDED) ou conflito temporal de motorista/veículo em outras viagens ativas (DRIVER_TIME_CONFLICT, VEHICLE_TIME_CONFLICT);
- PostgresTripRepository e TripManagementService com concorrência otimista (version), publicação atômica no Transactional Outbox e auditoria imutável em audit.audit_records;
- TripsModule e TripController expondo endpoints REST validados com Zod (/trips/plan, /trips, /trips/:id, /assign-driver, /assign-vehicle, /confirm, /dispatch, /complete, /cancel, /terminate, /stops, /stops/:stopId/arrive, /stops/:stopId/complete, /capacity, /assignments);
- 19 suítes e 151 testes unitários locais aprovados (+7 novos testes em trips.spec.ts) e suíte completa de integração PostgreSQL com PostGIS em trips.integration-spec.ts;
- build:api, build:web, lint:api e lint:web validados com 0 erros;
- CI remoto verificado em 2026-12-02 no GitHub Actions (commit b4d260d): quality (lint:api, lint:web, build:api, build:web, 151 testes unitários), integration (runner de migrations com 0001 a 0012 em banco limpo, 13 suítes de testes de integração) e security (SCA, gitleaks, CodeQL) todos aprovados com 100% de sucesso.

## Planning, Route Plans & Human-in-the-Loop Recommendations (M4 Incremento 2 — Fechamento do Milestone M4)

- migration 0013_transport_planning_and_recommendations.sql adicionada com tabelas transport.planning_snapshots, transport.route_plans (PostGIS geometry(LineString, 4326) + índice GIST), transport.optimization_recommendations, transport.recommendation_applications e coluna route_plan_id em transport.trips protegidas por RLS (app.tenant_id), FKs compostas tenant-aware e permissões RBAC seed (planning:read, planning:run, planning:review, planning:apply);
- entidade RoutePlan com histórico não-destrutivo de rotas (planos anteriores preservados como SUPERSEDED ao ativar um novo plano);
- entidade PlanningSnapshot imutável com hash SHA-256 determinístico dos insumos operacionais;
- porta IOptimizerPort e adaptador determinístico inicial DeterministicOptimizerAdapter integrados ao EligibilityService (M2) com estratégia best-fit de capacidade e diagnóstico explícito INFEASIBLE, sem jamais mutar Trip diretamente;
- agregado OptimizationRecommendation seguindo a máquina de estados oficial (GENERATED -> UNDER_REVIEW -> APPROVED -> APPLIED / REJECTED / EXPIRED / STALE / FAILED_APPLICATION) e registro de auditoria em transport.recommendation_applications;
- workflow human-in-the-loop com revalidação de versão da viagem (expectedTripVersion), prazo valid_until, elegibilidade e capacidade na aplicação, marcando automaticamente recomendações obsoletas como STALE sem corromper a Trip;
- consulta de timeline consolidada da viagem (/planning/trips/:tripId/timeline) agregando paradas, alocações, planos de rota e recomendações;
- PlanningModule e PlanningController expondo endpoints REST validados com Zod com publicação atômica no Transactional Outbox e auditoria append-only em audit.audit_records;
- 20 suítes e 158 testes unitários locais aprovados (+7 novos testes em planning.spec.ts) e suíte completa de integração PostgreSQL com PostGIS em planning.integration-spec.ts;
- build:api, build:web, lint:api e lint:web validados com 0 erros;
- CI remoto verificado em 2026-12-03 no GitHub Actions (commit 4dd91b4): quality (lint:api, lint:web, build:api, build:web, 158 testes unitários), integration (runner de migrations com 0001 a 0013 em banco limpo, 14 suítes de testes de integração) e security (SCA, gitleaks, CodeQL) todos aprovados com 100% de sucesso;
- Milestone M4 (Planning + Trip Core) 100% concluído e arquivado.

## Boarding, Dropoff, 5m No-Show & 30m Cancellation Cutoff (M5 Incremento 1)

- migration 0014_transport_boarding_dropoff_noshow.sql adicionada com tabelas transport.boardings, transport.boarding_events, transport.boarding_disputes, transport.pickup_waits, transport.passenger_cancellations, transport.dropoffs e transport.dropoff_events protegidas por RLS (app.tenant_id), FKs compostas tenant-aware e permissões RBAC seed (boarding:read, boarding:driver, boarding:passenger, boarding:admin);
- máquinas de estado puras de Boarding e Dropoff suportando dupla confirmação em qualquer ordem (motorista-primeiro ou passageiro-primeiro), exceção administrativa auditada (`OPERATIONALLY_ACCEPTED_PASSENGER_PENDING`) e contestação formal do passageiro (`CONTESTED` + `transport.boarding_disputes`) sem apagar histórico;
- entidade PickupWait impondo tolerância oficial de 5 minutos (300s) antes de habilitar fechamento como `NO_SHOW`;
- entidade PassengerCancellation impondo cutoff operacional de 30 minutos (1800s) com `cutoff_snapshot_seconds` salvo no registro e suporte a exceção administrativa auditada;
- liberação de assento (`DROPPED_OFF`) condicionada à validação do desembarque (`VALIDATED_DROPOFF`);
- BoardingModule e BoardingController integrados ao AppModule com publicação atômica no Transactional Outbox e auditoria imutável em audit.audit_records;
- 21 suítes e 163 testes unitários locais aprovados (+5 novos testes em boarding.spec.ts) e suíte completa de integração PostgreSQL em boarding.integration-spec.ts;
- CI remoto verificado em 2026-12-03 no GitHub Actions (commit 468c171): quality, integration (migrations 0001 a 0014 em banco limpo, 15 suítes de integração) e security todos aprovados com 100% de sucesso.

## Mobile Offline Sync Protocol (M5 Incremento 2 — Fechamento do Milestone M5)

- migration 0015_mobile_offline_sync.sql adicionada com tabelas `integration.mobile_devices` e `integration.mobile_commands` (constraint `UNIQUE (tenant_id, client_event_id)` + RLS obrigatório + seed RBAC `mobile_sync:read`, `mobile_sync:write`);
- endpoints minimizados de operação offline `GET /driver/me/active-operation` (apenas viagem atribuída, paradas, passageiros necessários e policy snapshots `tolerance=300s`, `cutoff=1800s`) e `GET /passenger/me/current-operation` (exclusivamente a própria operação do passageiro, sem expor frota ou terceiros);
- protocolo `POST /mobile/sync` com deduplicação idempotente por `client_event_id` (`ALREADY_APPLIED`), preservação de `device_recorded_at` e `server_received_at`, classificação de eventos tardios (`ACCEPTED_LATE`) e anomalias de relógio (`CLOCK_ANOMALY`), reconciliação semântica sem last-write-wins, isolamento de erros por item no lote e sinalização `fullResyncRequired` para cursores inválidos/expirados;
- endurecimento do CI de integração (`.github/workflows/ci.yml` com `PIPESTATUS[0]` e annotations) + helper `createRlsAppPool` (`NOSUPERUSER NOBYPASSRLS`) validando RLS real em PostgreSQL em todas as 16 suítes de integração (corrigindo também defeitos históricos de rollback de auditoria/revogação em `auth.service.ts`, transações de leitura em `clients`/`workforce`, `actor_type` em `subscription-management.service.ts` e `assigned_by` em `postgres-iam.repository.ts`);
- 22 suítes e 165 testes unitários locais + 16 suítes completas de integração PostgreSQL/PostGIS aprovadas;
- CI remoto verificado em 2026-12-03 no GitHub Actions (commit 4e85001): quality, integration (migrations 0001 a 0015 em banco limpo, 16/16 suítes com RLS real) e security todos aprovados com 100% de sucesso;
- Milestone M5 (Boarding + Dropoff + No-Show + Offline Sync) 100% concluído e arquivado.

## Tracking Sessions & Dedicated Position Ingestion (M6 Incremento 1)

- migration 0016_tracking_sessions_and_positions.sql adicionada criando schema `tracking` com tabelas `tracking.operational_tracking_sessions`, `tracking.position_events` (PostGIS `geography(Point,4326)`, deduplicação idempotente por `(tenant_id, position_id)`) e `tracking.current_positions` protegidas por RLS (app.tenant_id) e seed RBAC (`tracking:read`, `tracking:ingest`, `tracking:session:manage`, `tracking:passenger:read`);
- guard LGPD de sessão operacional: sessões só podem ser abertas para `Trip` (`CONFIRMED`/`IN_PROGRESS`) ou `WorkService` ativo, rejeitando ingestão fora de sessão ativa com `TRACKING_CONTEXT_NOT_ACTIVE`;
- ingestão dedicada de telemetria GPS em lote (`POST /tracking/positions`) atualizando `tracking.current_positions` por `recorded_at_device` sem emitir spam de GPS bruto no `integration.outbox_events`;
- gate rigoroso de visibilidade do passageiro (`GET /tracking/passenger/current-vehicle`): valida vínculo ativo do funcionário na `Trip` e bloqueia visualização de qualquer outro veículo com `PASSENGER_VEHICLE_VISIBILITY_DENIED` (HTTP 403);
- 23 suítes e 167 testes unitários locais + 17 suítes completas de integração PostgreSQL/PostGIS aprovadas;
- CI remoto verificado em 2026-12-03 no GitHub Actions (commit 39b18a1): quality, integration (migrations 0001 a 0016 em banco limpo, 17/17 suítes com RLS real) e security todos aprovados com 100% de sucesso.

## Realtime Gateway & Operations Center (M6 Incremento 2 — Fechamento do Milestone M6)

- migration 0017_ops_alerts_and_retention.sql adicionada com tabelas `tracking.operational_alerts` (ciclo `OPEN` → `ACKNOWLEDGED` → `RESOLVED`, severidades `LOW`/`MEDIUM`/`HIGH`/`CRITICAL`, concorrência otimista) e `tracking.retention_policies` (retenção/expurgo LGPD por tenant) protegidas por RLS (app.tenant_id) e seed RBAC (`ops:read`, `ops:alerts:write`, `ops:realtime:subscribe`, `ops:retention:admin`);
- RealtimeGatewayService com autorizador server-side de subscrições (`operations.overview`, `trip.{id}`, `vehicle.{id}`, `user.self`, `emergency.{id}`) bloqueando passageiros de subscreverem `operations.overview` ou veículos não vinculados à própria viagem ativa (`REALTIME_SUBSCRIPTION_DENIED`, HTTP 403) e gerador de envelopes realtime padronizados;
- read models especializados do CCO (`GET /operations/overview`, `GET /operations/trips`, `GET /operations/vehicles`, `GET /operations/trips/:id/context`), gestão auditada de alertas semânticos com Outbox e hook de retenção/expurgo LGPD (`POST /operations/retention/purge-positions`) isolado por tenant;
- 24 suítes e 169 testes unitários locais + 18 suítes completas de integração PostgreSQL/PostGIS aprovadas;
- CI remoto verificado em 2026-12-03 no GitHub Actions (commit 4fa3f37): quality, integration (migrations 0001 a 0017 em banco limpo, 18/18 suítes com RLS real) e security todos aprovados com 100% de sucesso;
- Milestone M6 (Tracking + Realtime + Operations Center) 100% concluído e arquivado.

## Service Geofence Lifecycle & Escalation (M7 Incremento 1 — Fechamento do Milestone M7)

- migration 0018_service_geofence_events_and_execution.sql adicionada expandindo `service.work_services` (`READY_TO_START`, `ACTIVE`, `geofence_state`, `actual_start_at`, `actual_end_at`) e criando `service.service_attendance`, `service.geofence_events` (append-only com PostGIS `geography(Point,4326)`, `transport_delay_evidence_trip_id` e invariante SQL `CHECK (blame_assigned = false)`) e `service.geofence_escalation_policies` (configurável por empresa cliente com `CHECK (auto_blame_prohibited = true)`), todas protegidas por RLS (app.tenant_id) e seed RBAC (`work_services:execute`, `work_services:geofence:admin`);
- guards de início e conclusão de `WorkService`: valida funcionário atribuído (`WRONG_EMPLOYEE_FOR_SERVICE`), janela horária permitida (`EARLY_START_NOT_ALLOWED`, `EARLY_COMPLETION_NOT_ALLOWED`) e contenção geográfica via PostGIS (`ST_Covers` para polígono / `ST_DWithin` para raio, bloqueando fora da cerca com `OUTSIDE_SERVICE_GEOFENCE`), permitindo conclusão excepcional apenas mediante exceção administrativa auditada;
- transições de saída (`EXIT`) e retorno (`RETURN`) de geofence durante serviço `ACTIVE` mantêm o status principal `ACTIVE`, alternam apenas `geofence_state` (`OUTSIDE_GEOFENCE` / `INSIDE_GEOFENCE`), avaliam escalonamento configurável (`NONE` / `NOTIFY_SUPERVISOR` / `ESCALATE_CLIENT`) sem atribuição automática de culpa e preservam `device_recorded_at`, `server_received_at` e evidência de atraso de transporte (`transport_delay_evidence_trip_id`);
- 25 suítes e 172 testes unitários locais + 19 suítes completas de integração PostgreSQL/PostGIS aprovadas;
- CI remoto verificado em 2026-12-03 no GitHub Actions (commit 6a30610): quality, integration (migrations 0001 a 0018 em banco limpo, 19/19 suítes com RLS real) e security todos aprovados com 100% de sucesso;
- Milestone M7 (Service Execution + Geofence + Escalation) 100% concluído e arquivado.

## Fleet Weekly Inspections & Vehicle Handover (M8 Incremento 1)

- migration 0019_fleet_inspections_and_handover.sql adicionada com tabelas `fleet.vehicle_inspections` (`UNIQUE (tenant_id, vehicle_id, inspection_week)`), `fleet.inspection_items`, `fleet.inspection_evidence`, `fleet.vehicle_handovers`, `fleet.handover_records` e `fleet.handover_divergences` protegidas por RLS (app.tenant_id), FKs compostas tenant-aware e seed RBAC (`fleet_ops:read`, `fleet_ops:inspect`, `fleet_ops:handover`, `fleet_ops:review`);
- inspeções semanais com classificação automática (`VALID`, `VALID_WITH_FINDINGS`, `FAILED_CRITICAL`), avanço não-regressivo de `odometer_km`, auto-bloqueio do veículo (`operational_status = 'OUT_OF_SERVICE'`) e sinalização de viagens futuras impactadas em caso de falha crítica (`VehicleBlocked` no Outbox);
- fluxo de handover (`OPEN` → `OUTGOING_RECORDED` → `COMPLETED` / `COMPLETED_WITH_DIVERGENCE`) comparando odômetro, combustível e novas avarias entre registros imutáveis de saída e entrada sem apagar histórico e sem bloquear automaticamente a operação do veículo;
- 26 suítes e 174 testes unitários locais + 20 suítes completas de integração PostgreSQL/PostGIS aprovadas;
- CI remoto verificado em 2026-12-03 no GitHub Actions (commit 20671f6): quality, integration (migrations 0001 a 0019 em banco limpo, 20/20 suítes com RLS real) e security todos aprovados com 100% de sucesso.

## Fleet Refueling, Maintenance & Document Compliance Expiry (M8 Incremento 2 — Fechamento do Milestone M8)

- migration 0020_fleet_refueling_maintenance_compliance.sql adicionada com tabelas `fleet.refuelings` (`numeric(12,3)` litros, `numeric(19,4)` valor, `odometer_anomaly`), `fleet.maintenance_plans`, `fleet.maintenance_events` e `fleet.document_alert_policies` protegidas por RLS (app.tenant_id), FKs compostas tenant-aware e seed RBAC (`fleet_ops:refuel`, `fleet_ops:maintenance`, `fleet_ops:compliance`);
- registro de abastecimentos com detecção de regressão de odômetro (`FLAGGED` + `odometerAnomaly: true`) sem regredir `fleet.vehicles.odometer_km`;
- gestão de planos/eventos de manutenção preventiva e corretiva com transição operacional (`IN_MAINTENANCE` ↔ `AVAILABLE`) e projeção exata de custos de frota usando inteiros escalados (`BigInt`) sem erro de ponto flutuante;
- motor configurável de vencimento documental (`VALID` → `EXPIRING` → `EXPIRED`) com auto-bloqueio de veículos com documento obrigatório vencido (`OUT_OF_SERVICE`) e sinalização de viagens futuras impactadas (`VehicleDocumentExpiredBlocked`);
- 27 suítes e 176 testes unitários locais + 21 suítes completas de integração PostgreSQL/PostGIS aprovadas;
- CI remoto verificado em 2026-12-04 no GitHub Actions (commit 9884c9a): quality, integration (migrations 0001 a 0020 em banco limpo, 21/21 suítes com RLS real) e security todos aprovados com 100% de sucesso;
- Milestone M8 (Fleet Operations) 100% concluído e arquivado.

## Safety Occurrences & Emergency SOS (M9 Incremento 1)

- migration 0021_safety_occurrences_and_sos.sql adicionada criando o schema `safety` com tabelas `safety.occurrences`, `safety.occurrence_evidence`, `safety.occurrence_actions`, `safety.emergencies` (`UNIQUE (tenant_id, client_event_id)` para deduplicação idempotente de SOS), `safety.emergency_passenger_snapshot` e `safety.emergency_actions` protegidas por RLS (app.tenant_id), FKs compostas tenant-aware e seed RBAC (`safety:read`, `safety:occurrence:write`, `safety:sos:trigger`, `safety:sos:manage`);
- protocolo operacional de ocorrências (`OPEN` → `UNDER_REVIEW` → `ACTION_TAKEN` → `CLOSED`) com anexação de evidências e registro append-only de ações operacionais;
- protocolo crítico de emergência SOS (`TRIGGERED` → `ACKNOWLEDGED` → `RESPONDING` → `CONTAINED` → `RESOLVED` → `CLOSED`), com captura imutável de snapshot dos passageiros embarcados/alocados no momento do acionamento, alerta imediato `CRITICAL` no CCO (`tracking.operational_alerts`), isolamento de contexto no Outbox e auditoria imutável em `audit.audit_records`;
- 28 suítes e 178 testes unitários locais + 22 suítes completas de integração PostgreSQL/PostGIS aprovadas (`safety.spec.ts` e `safety.integration-spec.ts`).

## Breakdown Contingency & Replanning (M9 Incremento 2 — Fechamento do Milestone M9)

- migration 0022_safety_breakdown_contingency.sql adicionada com tabela `safety.contingency_plans` (ciclo `RECOMMENDED` → `APPROVED` → `EXECUTED` / `REJECTED`, concorrência otimista, FKs compostas tenant-aware, RLS obrigatório e seed RBAC `safety:contingency:manage`);
- motor determinístico de recomendação de contingência de pane (`computeBreakdownRecommendation`) avaliando veículos elegíveis disponíveis por best-fit (`REPLACE_VEHICLE`), divisão de viagem (`SPLIT_TRIP`) ou escalonamento manual (`MANUAL_INTERVENTION`);
- execução estritamente human-in-the-loop: bloqueio de execução sem aprovação explícita (`CONTINGENCY_NOT_APPROVED`), registro append-only de substituição de veículo (`vehicle_assignments` com encerramento `REPLACED` do veículo avariado + novo intervalo ativo do substituto), bloqueio operacional do veículo avariado (`OUT_OF_SERVICE`), publicação atômica no Outbox (`BreakdownContingencyRecommended`, `BreakdownContingencyApproved`, `BreakdownContingencyExecuted`) e auditoria em `audit.audit_records`;
- atualização preventiva de `apps/api/test/helpers/rls-test-pool.ts` incluindo `safety`, `billing`, `fiscal`, `notifications` e `reporting` nas concessões da role não-privilegiada `transport_app` (`NOSUPERUSER NOBYPASSRLS`);
- 29 suítes e 180 testes unitários locais + 23 suítes completas de integração PostgreSQL/PostGIS com RLS real aprovadas (`contingency.spec.ts`, `contingency.integration-spec.ts`, `migration-runner.integration-spec.ts`);
- CI remoto verificado em 2026-12-07 no GitHub Actions (commit c808fcc, Run ID 47904684383): quality, integration (migrations 0001 a 0022 em banco limpo, 23/23 suítes com RLS real) e security todos aprovados com 100% de sucesso;
- Milestone M9 (Safety, Occurrences, Emergency SOS & Breakdown Contingency) 100% concluído e arquivado (10 de 15 marcos concluídos — ~67% da Etapa 10).

## Optimization Engine — Policies, Matrix, Multi-Mode Solver & Reproducibility (M10.1 + M10.2 — Fechamento do Milestone M10)

- migration 0023_optimization_policies_and_runs.sql adicionada com tabelas `transport.optimization_policies` (políticas versionadas de pesos, prioridades lexicográficas e penalidades monotônicas de estabilidade `PLANNED <= CONFIRMED <= DISPATCHED <= IN_PROGRESS`), `transport.travel_time_matrices` (cache determinístico por hash SHA-256 + TTL), `transport.optimization_runs` (proveniência completa por `planning_snapshot_id`, `policy_version`, `seed`, `max_runtime_ms` e `data_quality`) e evolução não-destrutiva de `transport.optimization_recommendations` (`optimization_run_id`, `policy_version`, `data_quality`, `confidence`), todas protegidas por RLS estrito (`FORCE ROW LEVEL SECURITY`), FKs compostas tenant-aware e seed RBAC (`optimization:policy:manage`, `optimization:run`);
- porta `IRoutingProviderPort` + adaptador geodésico determinístico `HaversineRoutingProviderAdapter` (OPT-08, independente de provedores externos de mapa);
- porta `IOptimizationEnginePort` + solver combinatório/OR `OrHeuristicOptimizationSolver` suportando os 4 modos oficiais (`BATCH`, `INCREMENTAL`, `REPLANNING`, `CONTINGENCY` com `MULTI_VEHICLE_RESCUE`), capacidade avaliada por segmento `[stop_i -> stop_{i+1}]` (OPT-03), hard constraints invioláveis (OPT-02), classificação explícita `INFEASIBLE` e `INFEASIBLE_WITHOUT_OVERRIDE` (OPT-10), penalidade de estabilidade em replanejamento (OPT-04), impacto estruturado `before/after/delta` + explicabilidade (OPT-05) e reprodutibilidade determinística via `POST /optimization/runs/:runId/reproduce` sobre o `PlanningSnapshot` imutável (OPT-07);
- boundary Python + Operations Research materializado em `services/optimization/solver.py` com contrato JSON versionado;
- hardening do helper de testes RLS (`apps/api/test/helpers/rls-test-pool.ts`) com `pool.on('error')` e `max: 5`;
- 31 suítes e 189 testes unitários locais + 25 suítes completas de integração PostgreSQL/PostGIS com RLS real aprovadas (`optimization-governance.spec.ts`, `optimization-governance.integration-spec.ts`, `optimization-engine.spec.ts`, `optimization-engine.integration-spec.ts`);
- CI remoto verificado em 2026-12-07 no GitHub Actions (commit d035090, Run ID 47934381990): quality, integration (migrations 0001 a 0023 em banco limpo, 25/25 suítes com RLS real) e security todos aprovados com 100% de sucesso;
- Milestone M10 (Optimization Engine) 100% concluído e arquivado (11 de 15 marcos concluídos — ~73% da Etapa 10).

## Versioned Contracts, Controlled Billing DSL, Cycles, Disputes & Partial Invoicing (M11.1 + M11.2 — Fechamento do Milestone M11)

- migration 0024_crm_contracts_and_billing_rules.sql adicionada com `crm.contracts`, `crm.contract_versions` (imutável após ativação com `rules_snapshot jsonb` e vigência `valid_from`/`valid_to`) e `crm.billing_rules` (DSL declarativa controlada `PER_PASSENGER`, `PER_TRIP`, `PER_KM`, `PER_VEHICLE_DAY`, `PER_TIME`, `FIXED`, `COMPOSITE`, sem código arbitrário), todas com RLS estrito (`FORCE ROW LEVEL SECURITY`), FKs compostas tenant-aware e seed RBAC;
- migration 0025_billing_cycles_preinvoices_and_invoices.sql adicionada criando schema `billing` com `billing.billing_cycles`, `billing.pre_invoices`, `billing.billing_items` (`numeric(19,4)`, `UNIQUE` idempotente por fato+regra), `billing.billing_disputes`, `billing.invoices`, `billing.invoice_items` (`UNIQUE (tenant_id, billing_item_id)` contra cobrança duplicada) e `billing.financial_adjustments` (append-only);
- Value Object `MoneyDecimal` em `BigInt` puro (zero float, escala `10^4`, política explícita de arredondamento `HALF_UP`/`HALF_EVEN`/`UP`/`DOWN` com registro de intermediário não-arredondado), detector de ambiguidade de regras antes da ativação e `BillingRuleEvaluator` com provenance integral (`calculation_snapshot`);
- `BillingCycleService` calculando pré-faturas idempotentemente sobre `transport.trips` concluídas sem mutar fatos operacionais, gate multi-company de revisão/contestação, ajustes append-only sem sobrescrever o valor original do item e faturamento parcial preservando itens contestados no ciclo original;
- hardening definitivo de todas as 27 suítes de integração contra erro assíncrono `57P01` em pools ociosos (`pool.on('error')` + `--shm-size=256m` no serviço PostGIS do CI);
- 33 suítes e 195 testes unitários locais + 27 suítes completas de integração PostgreSQL/PostGIS com RLS real aprovadas (`contracts-billing-dsl.spec.ts`, `contracts-billing-dsl.integration-spec.ts`, `billing-cycles.spec.ts`, `billing-cycles.integration-spec.ts`);
- CI remoto verificado em 2026-12-08 no GitHub Actions (commit 8c3bb2d, Run ID 48157234727): quality, integration (migrations 0001 a 0025 em banco limpo, 27/27 suítes com RLS real) e security todos aprovados com 100% de sucesso;
- Milestone M11 (Contracts & Billing) 100% concluído e arquivado (12 de 15 marcos concluídos — 80% da Etapa 10).

## Fiscal Provider Port, Payments (PIX/Boleto), Signed Webhooks & Reconciliation (Fechamento do Milestone M12)

- migration 0026_billing_fiscal_payments_and_reconciliation.sql adicionada criando o schema `fiscal` (`fiscal.fiscal_documents` com `UNIQUE (tenant_id, idempotency_key)` + índice parcial único por `invoice_id` contra emissão duplicada) e expandindo o schema `billing` com `billing.charges` (PIX/Boleto), `billing.payments` (`UNIQUE (tenant_id, provider, provider_transaction_id)`), `billing.payment_allocations`, `billing.reconciliations` (`AUTO`/`MANUAL`) e `billing.provider_webhook_receipts` (`UNIQUE (tenant_id, provider, provider_event_id)`), todas protegidas por RLS estrito (`FORCE ROW LEVEL SECURITY`), FKs compostas tenant-aware e seed RBAC;
- ports `IFiscalProviderPort` e `IPaymentProviderPort` + adapters iniciais `SimulatedNfseFiscalAdapter` e `SimulatedPixBoletoPaymentAdapter` (assinatura HMAC-SHA256 com `timingSafeEqual`, BILL-07 / BILL-08);
- `FiscalAndPaymentsService` com recuperação segura pós-timeout fiscal (`TIMEOUT_UNKNOWN` consulta `getStatus` antes de qualquer retry, eliminando duplicidade de NFS-e), deduplicação idempotente de webhooks assinados, suporte a pagamento parcial (600 + 400 = `PAID`), preservação de overpayment (`OVERPAYMENT_REVIEW`) e conciliação manual auditada com invariante de soma de alocações `<= payment.amount`;
- 34 suítes e 197 testes unitários locais + 28 suítes completas de integração PostgreSQL/PostGIS com RLS real aprovadas (`fiscal-payments.spec.ts`, `fiscal-payments.integration-spec.ts`);
- CI remoto verificado em 2026-12-08 no GitHub Actions (commit 4b145a1, Run ID 48165438408): quality, integration (migrations 0001 a 0026 em banco limpo, 28/28 suítes com RLS real) e security todos aprovados com 100% de sucesso;
- Milestone M12 (Fiscal + Payments) 100% concluído e arquivado (13 de 15 marcos concluídos — ~87% da Etapa 10).

## Analytics Projections, Scoped Exports, Public API v1 & Signed Outbound Webhooks (Fechamento do Milestone M13)

- migration 0027_reporting_exports_and_public_integrations.sql adicionada criando o schema `reporting` (`reporting.daily_operational_kpis`, `reporting.financial_kpi_snapshots`, `reporting.export_jobs`) e expandindo o schema `integration` (`integration.api_keys`, `integration.webhook_subscriptions`, `integration.webhook_deliveries` com `UNIQUE (tenant_id, subscription_id, event_id)`, `integration.notification_intents`), todas com RLS estrito (`FORCE ROW LEVEL SECURITY`), FKs compostas tenant-aware e seed RBAC;
- módulo `IntegrationsReportingModule` registrado em `AppModule` com projeções materializadas separadas das consultas operacionais (`ReportingService`), exportações CSV anti-formula-injection e escopadas por `client_company_id` (`EXPORT_SCOPE_DENIED`), portabilidade LGPD por tenant com checksum SHA-256, API Pública v1 autenticada por chaves SHA-256 com escopo e revogação (`PublicApiV1Controller`) e webhooks de saída assinados HMAC-SHA256 com backoff exponencial até `DEAD_LETTER` e deduplicação idempotente;
- 35 suítes e 200 testes unitários locais + 29 suítes completas de integração PostgreSQL/PostGIS com RLS real aprovadas (`integrations-reporting.spec.ts`, `integrations-reporting.integration-spec.ts`);
- CI remoto verificado em 2026-12-08 no GitHub Actions (commit 00f770f, Run ID 48172844926): quality, integration (migrations 0001 a 0027 em banco limpo, 29/29 suítes com RLS real) e security (SCA, gitleaks, CodeQL) todos aprovados com 100% de sucesso;
- Milestone M13 (Analytics + Exports + Integrations) 100% concluído e arquivado (14 de 15 marcos concluídos — ~93% da Etapa 10).

## Hardening, Mandatory E2E Suite, Global RLS Audit & Pilot Readiness (Fechamento do Milestone M14 — 100% da Etapa 10)

- migration 0028_pilot_rls_force_hardening.sql adicionada garantindo `FORCE ROW LEVEL SECURITY` em 100% das tabelas tenant-scoped de todos os schemas da plataforma (`platform`, `iam`, `crm`, `workforce`, `fleet`, `service`, `transport`, `tracking`, `safety`, `billing`, `fiscal`, `reporting`, `audit`, `integration`);
- `SlidingWindowRateLimiter` particionado por classe de tráfego (`SOS_CRITICAL`, `OPERATIONAL`, `PUBLIC_API`, `REPORTING_EXPORT`), assegurando que saturação de workloads analíticos ou API pública nunca bloqueie acionamentos de emergência SOS;
- `PilotTelemetryService` + endpoint `GET /health/sli` expondo percentis p50/p95/p99 de latência, taxa de erro e contadores operacionais/segurança sem alta cardinalidade de `tenant_id` nem PII;
- runbooks operacionais e checklist de entrada em piloto publicados em `docs/runbooks/` (`INCIDENT-AND-SOS-RUNBOOK.md`, `DR-BACKUP-RESTORE-RUNBOOK.md`, `PILOT-READINESS-CHECKLIST.md`);
- suíte automatizada de hardening e E2E (`pilot-hardening.spec.ts` + `pilot-e2e-hardening.integration-spec.ts`) validando: auditoria global de RLS em catálogo PostgreSQL (`0` violações), burst concorrente de 20 acionamentos SOS (10 únicos + 10 replays deduplicados), fluxo vertical completo de ponta-a-ponta (Tenant → Master Data → Trip → OptimizationEngine Human-in-the-loop → SOS → Billing → NFS-e → PIX Signed Webhook → KPIs Materializados & Portabilidade LGPD) e isolamento multitenant com zero vazamento;
- 36 suítes e 202 testes unitários locais + 30 suítes completas de integração PostgreSQL/PostGIS com RLS real aprovadas;
- CI remoto verificado em 2026-12-08 no GitHub Actions (commit e25c60f, Run ID 48178706252): quality, integration (migrations 0001 a 0028 em banco limpo, 30/30 suítes com RLS real) e security (SCA, gitleaks, CodeQL) todos aprovados com 100% de sucesso;
- **Milestone M14 (Hardening / Pilot Readiness) 100% concluído e arquivado — 15 de 15 marcos concluídos (100% da Etapa 10).**








