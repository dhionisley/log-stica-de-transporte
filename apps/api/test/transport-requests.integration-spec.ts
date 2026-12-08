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
import { PostgresTransportRequestRepository } from '../src/modules/transport-requests/infrastructure/postgres-transport-request.repository';
import {
  TransportRequestManagementService,
  TransportRequestNotFoundError,
} from '../src/modules/transport-requests/application/transport-request-management.service';
import {
  StaleTransportRequestVersionError,
  TransportRequestDomainError,
} from '../src/modules/transport-requests/domain/transport-request.types';

const baseConnectionString =
  process.env.TEST_DATABASE_URL ??
  'postgresql://transport:transport@127.0.0.1:5432/transport';

function getDbUrlForDatabase(dbName: string): string {
  const url = new URL(baseConnectionString);
  url.pathname = `/${dbName}`;
  return url.toString();
}

describe('TransportRequests PostgreSQL Integration, Versioning & Review Invalidation', () => {
  const adminPool = new Pool({ connectionString: baseConnectionString });
  adminPool.on('error', () => undefined);
  const realMigrationsDir = path.resolve(__dirname, '../../../infrastructure/migrations');

  const testDbName = `test_tr_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
  let testPool: Pool;
  let appPool: Pool;
  let tenantService: TenantManagementService;
  let clientCompanyService: ClientCompanyManagementService;
  let workforceService: WorkforceManagementService;
  let locationService: LocationManagementService;
  let requestService: TransportRequestManagementService;

  let tenantAId: string;
  let tenantBId: string;
  let companyAId: string;
  let companyBId: string;
  let employee1Id: string;
  let employee2Id: string;
  let pickupLocationId: string;
  let destLocationId: string;

  const validAddress = {
    street: 'Av. Brigadeiro Faria Lima',
    number: '2000',
    neighborhood: 'Jardim Paulistano',
    city: 'São Paulo',
    state: 'SP',
    postalCode: '01451-000',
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

    const requestRepo = new PostgresTransportRequestRepository(appPool);
    requestService = new TransportRequestManagementService(
      appPool,
      requestRepo,
      clientCompanyRepo,
      workforceRepo,
      locationRepo,
      outboxRepo,
    );

    const tenantA = await tenantService.provisionTenant({
      legalName: 'Transport Req Tenant A',
      slug: `tr-a-${Date.now()}`,
    });
    tenantAId = tenantA.id;

    const tenantB = await tenantService.provisionTenant({
      legalName: 'Transport Req Tenant B',
      slug: `tr-b-${Date.now()}`,
    });
    tenantBId = tenantB.id;

    const compA = await clientCompanyService.create(tenantAId, {
      legalName: 'Cliente Transportes A Ltda',
      commercialName: 'Cliente A',
      taxId: '33.000.167/0001-01',
    });
    companyAId = compA.id;

    const compB = await clientCompanyService.create(tenantAId, {
      legalName: 'Cliente Transportes B SA',
      commercialName: 'Cliente B',
      taxId: '11.222.333/0001-81',
    });
    companyBId = compB.id;

    const person1 = await workforceService.createPerson(tenantAId, {
      fullName: 'Passageiro Um',
      documentRef: '529.982.247-25',
    });
    const emp1 = await workforceService.createEmployee(tenantAId, { personId: person1.id });
    employee1Id = emp1.id;

    const person2 = await workforceService.createPerson(tenantAId, {
      fullName: 'Passageiro Dois',
      documentRef: '111.444.777-35',
    });
    const emp2 = await workforceService.createEmployee(tenantAId, { personId: person2.id });
    employee2Id = emp2.id;

    const pickupLoc = await locationService.create(tenantAId, {
      clientCompanyId: companyAId,
      name: 'Ponto Embarque Central',
      locationType: 'STOP_POINT',
      addressStructured: validAddress,
      point: { latitude: -23.568, longitude: -46.692 },
    });
    pickupLocationId = pickupLoc.id;

    const destLoc = await locationService.create(tenantAId, {
      clientCompanyId: companyAId,
      name: 'Fábrica Destino',
      locationType: 'CLIENT_SITE',
      addressStructured: validAddress,
      point: { latitude: -23.610, longitude: -46.710 },
    });
    destLocationId = destLoc.id;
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

  it('creates immutable versions, computes diff, enforces review invalidation and confirms current version', async () => {
    const pickupV1 = new Date(Date.now() + 24 * 60 * 60 * 1000);
    const pickupV2 = new Date(pickupV1.getTime() + 30 * 60 * 1000);

    // 1. Criar solicitação (v1, DRAFT)
    const created = await requestService.create(
      tenantAId,
      {
        clientCompanyId: companyAId,
        requestedPickupAt: pickupV1,
        pickupLocationId,
        destinationLocationId: destLocationId,
        passengers: [{ employeeId: employee1Id }],
      },
      'system',
      companyAId,
    );
    expect(created.status).toBe('DRAFT');
    expect(created.currentVersionNo).toBe(1);
    expect(created.currentVersion?.passengers).toHaveLength(1);

    // 2. Submeter solicitação
    const submitted = await requestService.submit(tenantAId, created.id, 'system', companyAId);
    expect(submitted.status).toBe('SUBMITTED');

    // 3. Revisar durante análise -> gera v2 imutável com diff estruturado
    const revised = await requestService.revise(
      tenantAId,
      created.id,
      {
        requestedPickupAt: pickupV2,
        pickupLocationId,
        destinationLocationId: destLocationId,
        passengers: [
          { employeeId: employee1Id },
          { employeeId: employee2Id, specialRequirements: { frontSeat: true } },
        ],
        changeSummary: 'Inclusão do segundo colaborador e ajuste de 30min',
      },
      'system',
      companyAId,
    );
    expect(revised.currentVersionNo).toBe(2);
    expect(revised.status).toBe('SUBMITTED');

    // 4. Consultar histórico de versões e diff de v2
    const versions = await requestService.listVersions(tenantAId, created.id, companyAId);
    expect(versions).toHaveLength(2);
    expect(versions[0].versionNo).toBe(1);
    expect(versions[0].passengers).toHaveLength(1);
    expect(versions[1].versionNo).toBe(2);
    expect(versions[1].passengers).toHaveLength(2);

    const diff = await requestService.getVersionDiff(tenantAId, created.id, 2, companyAId);
    const diffFields = diff.changes.map((c) => c.fieldPath);
    expect(diffFields).toContain('requestedPickupAt');
    expect(diffFields).toContain(`passengers.${employee2Id}`);

    // 5. Review Invalidation: confirmar versão 1 (obsoleta) DEVE falhar
    await expect(
      requestService.confirm(tenantAId, created.id, { expectedVersionNo: 1 }),
    ).rejects.toThrow(StaleTransportRequestVersionError);

    // 6. Confirmar versão 2 (corrente) tem sucesso
    const confirmed = await requestService.confirm(tenantAId, created.id, { expectedVersionNo: 2 });
    expect(confirmed.status).toBe('CONFIRMED');
    expect(confirmed.currentVersionNo).toBe(2);

    // 7. Após CONFIRMED não aceita novas revisões
    await expect(
      requestService.revise(tenantAId, created.id, {
        requestedPickupAt: pickupV2,
        passengers: [{ employeeId: employee1Id }],
      }),
    ).rejects.toThrow(TransportRequestDomainError);

    // 8. Outbox e Auditoria gravados
    const outboxRes = await testPool.query<{ event_type: string }>(
      `SELECT event_type FROM integration.outbox_events WHERE aggregate_id = $1 ORDER BY occurred_at ASC`,
      [created.id],
    );
    const eventTypes = outboxRes.rows.map((r) => r.event_type);
    expect(eventTypes).toEqual(
      expect.arrayContaining([
        'TransportRequestCreated',
        'TransportRequestSubmitted',
        'TransportRequestRevised',
        'TransportRequestConfirmed',
      ]),
    );

    // 9. Gate multi-company e isolamento entre tenants
    await expect(
      requestService.findById(tenantAId, created.id, companyBId),
    ).rejects.toThrow(TransportRequestNotFoundError);

    await expect(
      requestService.findById(tenantBId, created.id),
    ).rejects.toThrow(TransportRequestNotFoundError);
  });

  it('supports rejection with reason and cancellation of draft requests', async () => {
    const pickup = new Date(Date.now() + 48 * 60 * 60 * 1000);

    const reqReject = await requestService.create(tenantAId, {
      clientCompanyId: companyAId,
      requestedPickupAt: pickup,
      passengers: [{ employeeId: employee1Id }],
    });
    await requestService.submit(tenantAId, reqReject.id);

    const rejected = await requestService.reject(tenantAId, reqReject.id, {
      expectedVersionNo: 1,
      reason: 'Capacidade indisponível no horário',
    });
    expect(rejected.status).toBe('REJECTED');
    expect(rejected.rejectionReason).toBe('Capacidade indisponível no horário');

    const reqCancel = await requestService.create(tenantAId, {
      clientCompanyId: companyBId,
      requestedPickupAt: pickup,
      passengers: [{ employeeId: employee2Id }],
    });
    const cancelled = await requestService.cancel(tenantAId, reqCancel.id, {
      reason: 'Turno desmarcado pelo cliente',
    });
    expect(cancelled.status).toBe('CANCELLED');
    expect(cancelled.cancellationReason).toBe('Turno desmarcado pelo cliente');
  });
});
