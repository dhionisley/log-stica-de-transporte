import * as path from 'node:path';
import { Pool } from 'pg';
import { createRlsAppPool } from './helpers/rls-test-pool';
import { MigrationRunner } from '../src/tooling/migration-runner';
import { PostgresOutboxRepository } from '../src/modules/outbox/infrastructure/postgres-outbox.repository';
import { PostgresTenantRepository } from '../src/modules/platform/infrastructure/postgres-tenant.repository';
import { TenantManagementService } from '../src/modules/platform/application/tenant-management.service';
import { PostgresClientCompanyRepository } from '../src/modules/clients/infrastructure/postgres-client-company.repository';
import { ClientCompanyManagementService } from '../src/modules/clients/application/client-company-management.service';
import { PostgresWorkforceRepository } from '../src/modules/workforce/infrastructure/postgres-workforce.repository';
import { WorkforceManagementService } from '../src/modules/workforce/application/workforce-management.service';
import { PostgresLocationRepository } from '../src/modules/locations/infrastructure/postgres-location.repository';
import { LocationManagementService } from '../src/modules/locations/application/location-management.service';
import { PostgresWorkServiceRepository } from '../src/modules/work-services/infrastructure/postgres-work-service.repository';
import {
  WorkServiceManagementService,
  WorkServiceConflictError,
  WorkServiceNotFoundError,
  WorkServiceOfferExpiredError,
} from '../src/modules/work-services/application/work-service-management.service';

const baseConnectionString =
  process.env.TEST_DATABASE_URL ??
  'postgresql://transport:transport@127.0.0.1:5432/transport';

function getDbUrlForDatabase(dbName: string): string {
  const url = new URL(baseConnectionString);
  url.pathname = `/${dbName}`;
  return url.toString();
}

describe('WorkServices & Scheduling PostgreSQL Integration', () => {
  const adminPool = new Pool({ connectionString: baseConnectionString });
  adminPool.on('error', () => undefined);
  const realMigrationsDir = path.resolve(__dirname, '../../../infrastructure/migrations');

  const testDbName = `test_ws_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
  let testPool: Pool;
  let appPool: Pool;
  let tenantService: TenantManagementService;
  let clientCompanyService: ClientCompanyManagementService;
  let workforceService: WorkforceManagementService;
  let locationService: LocationManagementService;
  let workServiceManagement: WorkServiceManagementService;

  let tenantAId: string;
  let tenantBId: string;
  let companyAId: string;
  let companyBId: string;
  let employeeId: string;
  let locationAId: string;
  let locationBId: string;

  const validAddress = {
    street: 'Av. Paulista',
    number: '1000',
    neighborhood: 'Bela Vista',
    city: 'São Paulo',
    state: 'SP',
    postalCode: '01310-100',
  };

  beforeAll(async () => {
    await adminPool.query(`CREATE DATABASE ${testDbName}`);
    testPool = new Pool({ connectionString: getDbUrlForDatabase(testDbName) });
    testPool.on('error', () => undefined);

    const runner = new MigrationRunner(testPool, {
      log: () => undefined,
      warn: () => undefined,
      error: () => undefined,
    });
    await runner.run(realMigrationsDir);

    appPool = await createRlsAppPool(testPool, baseConnectionString, testDbName);

    const tenantRepo = new PostgresTenantRepository();
    const outboxRepo = new PostgresOutboxRepository();
    tenantService = new TenantManagementService(appPool, tenantRepo, outboxRepo);

    const clientCompanyRepo = new PostgresClientCompanyRepository(appPool);
    clientCompanyService = new ClientCompanyManagementService(appPool, clientCompanyRepo, outboxRepo);

    const workforceRepo = new PostgresWorkforceRepository(appPool);
    workforceService = new WorkforceManagementService(appPool, workforceRepo, outboxRepo);

    const locationRepo = new PostgresLocationRepository(appPool);
    locationService = new LocationManagementService(appPool, locationRepo, clientCompanyRepo, outboxRepo);

    const workServiceRepo = new PostgresWorkServiceRepository(appPool);
    workServiceManagement = new WorkServiceManagementService(
      appPool,
      workServiceRepo,
      clientCompanyRepo,
      workforceRepo,
      locationRepo,
      outboxRepo,
    );

    // Tenants
    const tenantA = await tenantService.provisionTenant({
      legalName: 'Scheduling Tenant A',
      slug: `sched-a-${Date.now()}`,
    });
    tenantAId = tenantA.id;

    const tenantB = await tenantService.provisionTenant({
      legalName: 'Scheduling Tenant B',
      slug: `sched-b-${Date.now()}`,
    });
    tenantBId = tenantB.id;

    // Two client companies in Tenant A (multi-company employee scenario)
    const compA = await clientCompanyService.create(tenantAId, {
      legalName: 'Contratante Alpha Ltda',
      commercialName: 'Alpha',
      taxId: '33.000.167/0001-01',
    });
    companyAId = compA.id;

    const compB = await clientCompanyService.create(tenantAId, {
      legalName: 'Contratante Beta SA',
      commercialName: 'Beta',
      taxId: '11.222.333/0001-81',
    });
    companyBId = compB.id;

    // Person & Employee
    const person = await workforceService.createPerson(tenantAId, {
      fullName: 'Maria Colaboradora Escala',
      documentRef: '529.982.247-25',
    });
    const employee = await workforceService.createEmployee(tenantAId, {
      personId: person.id,
    });
    employeeId = employee.id;

    // Locations
    const locA = await locationService.create(tenantAId, {
      clientCompanyId: companyAId,
      name: 'Planta Alpha Norte',
      locationType: 'CLIENT_SITE',
      addressStructured: validAddress,
      point: { latitude: -23.561414, longitude: -46.655881 },
    });
    locationAId = locA.id;

    const locB = await locationService.create(tenantAId, {
      clientCompanyId: companyBId,
      name: 'Planta Beta Sul',
      locationType: 'CLIENT_SITE',
      addressStructured: validAddress,
      point: { latitude: -23.620000, longitude: -46.700000 },
    });
    locationBId = locB.id;
  });

  afterAll(async () => {
    if (appPool) {
      await appPool.end();
    }
    if (testPool) {
      await testPool.end();
    }
    await adminPool.query(`
      SELECT pg_terminate_backend(pid)
      FROM pg_stat_activity
      WHERE datname = '${testDbName}' AND pid <> pg_backend_pid();
    `);
    await adminPool.query(`DROP DATABASE IF EXISTS ${testDbName}`);
    await adminPool.end();
  });

  it('offers, accepts, detects conflicts and enforces multi-company privacy gate', async () => {
    const baseTime = Date.now() + 24 * 60 * 60 * 1000; // Amanhã
    const hour = 60 * 60 * 1000;

    // 1. Ofertar serviço na Empresa A
    const wsA = await workServiceManagement.create(tenantAId, {
      clientCompanyId: companyAId,
      employeeId,
      locationId: locationAId,
      startsAt: new Date(baseTime),
      endsAt: new Date(baseTime + 4 * hour),
      acceptanceDeadline: new Date(baseTime - 2 * hour),
    });
    expect(wsA.status).toBe('OFFERED');

    // Outbox e Auditoria gravados atomicamente
    const outboxRes = await testPool.query<{ event_type: string }>(
      `SELECT event_type FROM integration.outbox_events WHERE aggregate_id = $1 AND event_type = 'WorkServiceOffered'`,
      [wsA.id],
    );
    expect(outboxRes.rows).toHaveLength(1);

    // 2. Aceite tempestivo pelo colaborador
    const accepted = await workServiceManagement.accept(tenantAId, wsA.id, {
      source: 'MOBILE_APP',
    });
    expect(accepted.service.status).toBe('ACCEPTED');
    expect(accepted.acceptance.decision).toBe('ACCEPT');

    // 3. Bloqueio de conflito de agenda (sobreposição de horário)
    await expect(
      workServiceManagement.create(tenantAId, {
        clientCompanyId: companyBId,
        employeeId,
        locationId: locationBId,
        startsAt: new Date(baseTime + 2 * hour),
        endsAt: new Date(baseTime + 6 * hour),
        acceptanceDeadline: new Date(baseTime - hour),
      }),
    ).rejects.toThrow(WorkServiceConflictError);

    // 4. Bloqueio de tempo de deslocamento insuficiente entre locais distintos (< 60m)
    await expect(
      workServiceManagement.create(tenantAId, {
        clientCompanyId: companyBId,
        employeeId,
        locationId: locationBId,
        startsAt: new Date(baseTime + 4.5 * hour),
        endsAt: new Date(baseTime + 8 * hour),
        acceptanceDeadline: new Date(baseTime + hour),
      }),
    ).rejects.toThrow(WorkServiceConflictError);

    // 5. Agendamento válido na Empresa B com >= 60m de intervalo
    const wsB = await workServiceManagement.create(tenantAId, {
      clientCompanyId: companyBId,
      employeeId,
      locationId: locationBId,
      startsAt: new Date(baseTime + 5.5 * hour),
      endsAt: new Date(baseTime + 9 * hour),
      acceptanceDeadline: new Date(baseTime + 2 * hour),
    });
    expect(wsB.status).toBe('OFFERED');

    // 6. Gate de privacidade multi-company: Empresa A não vê escalas da Empresa B
    const listForCompanyA = await workServiceManagement.list(tenantAId, {}, companyAId);
    expect(listForCompanyA.items.every((item) => item.clientCompanyId === companyAId)).toBe(true);
    expect(listForCompanyA.items.some((item) => item.id === wsB.id)).toBe(false);

    await expect(
      workServiceManagement.findById(tenantAId, wsB.id, companyAId),
    ).rejects.toThrow(WorkServiceNotFoundError);

    // 7. Isolamento entre Tenants: Tenant B não vê serviço do Tenant A
    await expect(
      workServiceManagement.findById(tenantBId, wsA.id),
    ).rejects.toThrow(WorkServiceNotFoundError);
  });

  it('handles withdrawal request workflow and offer expiration', async () => {
    const baseTime = Date.now() + 72 * 60 * 60 * 1000;
    const hour = 60 * 60 * 1000;

    // 1. Criar e aceitar escala
    const ws = await workServiceManagement.create(tenantAId, {
      clientCompanyId: companyAId,
      employeeId,
      locationId: locationAId,
      startsAt: new Date(baseTime),
      endsAt: new Date(baseTime + 4 * hour),
      acceptanceDeadline: new Date(baseTime - 2 * hour),
    });
    await workServiceManagement.accept(tenantAId, ws.id);

    // 2. Solicitar desistência
    const withdrawal = await workServiceManagement.requestWithdrawal(
      tenantAId,
      ws.id,
      { reason: 'Imprevisto familiar' },
      employeeId,
    );
    expect(withdrawal.status).toBe('PENDING');

    // 3. Aprovar desistência -> cancela o serviço
    const reviewed = await workServiceManagement.reviewWithdrawal(
      tenantAId,
      withdrawal.id,
      { decision: 'APPROVE', reviewReason: 'Cobertura garantida' },
    );
    expect(reviewed.withdrawal.status).toBe('APPROVED');
    expect(reviewed.service.status).toBe('CANCELLED');

    // 4. Testar bloqueio após expiração da oferta
    const expiringWs = await workServiceManagement.create(tenantAId, {
      clientCompanyId: companyAId,
      employeeId,
      locationId: locationAId,
      startsAt: new Date(baseTime + 10 * hour),
      endsAt: new Date(baseTime + 14 * hour),
      acceptanceDeadline: new Date(baseTime + 8 * hour),
    });

    const afterDeadline = new Date(baseTime + 9 * hour);
    await expect(
      workServiceManagement.accept(tenantAId, expiringWs.id, {}, 'system', afterDeadline),
    ).rejects.toThrow(WorkServiceOfferExpiredError);
  });
});
