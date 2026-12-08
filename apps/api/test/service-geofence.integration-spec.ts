import * as path from 'node:path';
import { randomUUID } from 'node:crypto';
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
import { WorkServiceManagementService } from '../src/modules/work-services/application/work-service-management.service';
import { PostgresServiceGeofenceRepository } from '../src/modules/work-services/infrastructure/postgres-service-geofence.repository';
import { ServiceGeofenceExecutionService } from '../src/modules/work-services/application/service-geofence-execution.service';
import { WorkServiceDomainError } from '../src/modules/work-services/domain/work-service.types';

const baseConnectionString =
  process.env.TEST_DATABASE_URL ??
  'postgresql://transport:transport@127.0.0.1:5432/transport';

function getDbUrlForDatabase(dbName: string): string {
  const url = new URL(baseConnectionString);
  url.pathname = `/${dbName}`;
  return url.toString();
}

describe('Service Geofence Lifecycle & Escalation PostgreSQL PostGIS Integration', () => {
  const adminPool = new Pool({ connectionString: baseConnectionString });
  adminPool.on('error', () => undefined);
  const realMigrationsDir = path.resolve(__dirname, '../../../infrastructure/migrations');

  const testDbName = `test_sgeo_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
  let testPool: Pool;
  let appPool: Pool;
  let workServiceManagement: WorkServiceManagementService;
  let geofenceService: ServiceGeofenceExecutionService;

  let tenantAId: string;
  let tenantBId: string;
  let companyId: string;
  let emp1Id: string;
  let locationId: string;

  const siteLat = -23.5505;
  const siteLng = -46.6333;
  const farLat = -23.6200;
  const farLng = -46.7000;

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

    const outboxRepo = new PostgresOutboxRepository();
    const tenantService = new TenantManagementService(appPool, new PostgresTenantRepository(), outboxRepo);
    const clientRepo = new PostgresClientCompanyRepository(appPool);
    const clientService = new ClientCompanyManagementService(appPool, clientRepo, outboxRepo);
    const workforceRepo = new PostgresWorkforceRepository(appPool);
    const workforceService = new WorkforceManagementService(appPool, workforceRepo, outboxRepo);
    const locationRepo = new PostgresLocationRepository(appPool);
    const locationService = new LocationManagementService(appPool, locationRepo, clientRepo, outboxRepo);
    const workServiceRepo = new PostgresWorkServiceRepository(appPool);

    workServiceManagement = new WorkServiceManagementService(
      appPool,
      workServiceRepo,
      clientRepo,
      workforceRepo,
      locationRepo,
      outboxRepo,
    );
    geofenceService = new ServiceGeofenceExecutionService(
      appPool,
      new PostgresServiceGeofenceRepository(appPool),
      outboxRepo,
    );

    tenantAId = (await tenantService.provisionTenant({ legalName: 'GeoSrv A', slug: `gsv-a-${Date.now()}` })).id;
    tenantBId = (await tenantService.provisionTenant({ legalName: 'GeoSrv B', slug: `gsv-b-${Date.now()}` })).id;

    companyId = (
      await clientService.create(tenantAId, {
        legalName: 'Planta Industrial Geo SA',
        commercialName: 'Planta Geo',
        taxId: '33.000.167/0001-01',
      })
    ).id;

    const p1 = await workforceService.createPerson(tenantAId, {
      fullName: 'Colaborador Geofence',
      documentRef: '529.982.247-25',
    });
    emp1Id = (await workforceService.createEmployee(tenantAId, { personId: p1.id })).id;

    locationId = (
      await locationService.create(tenantAId, {
        clientCompanyId: companyId,
        name: 'Fábrica Centro SP',
        locationType: 'CLIENT_SITE',
        addressStructured: {
          street: 'Praça da Sé',
          number: '100',
          neighborhood: 'Sé',
          city: 'São Paulo',
          state: 'SP',
          postalCode: '01001-000',
        },
        point: { latitude: siteLat, longitude: siteLng },
        geofenceRadiusMeters: 250,
      })
    ).id;
  });

  afterAll(async () => {
    if (appPool) await appPool.end();
    if (testPool) await testPool.end();
    await adminPool.query(`
      SELECT pg_terminate_backend(pid) FROM pg_stat_activity
      WHERE datname = '${testDbName}' AND pid <> pg_backend_pid();
    `);
    await adminPool.query(`DROP DATABASE IF EXISTS ${testDbName}`);
    await adminPool.end();
  });

  it('enforces PostGIS geofence start/complete guards, preserves ACTIVE status on EXIT/RETURN, escalates without auto-blame and isolates by RLS', async () => {
    // Configura política de escalonamento da empresa cliente
    const policy = await geofenceService.configureEscalationPolicy(tenantAId, companyId, {
      notifyAfterSeconds: 60,
      escalateAfterSeconds: 300,
      notifySupervisor: true,
      notifyClientCompany: true,
    });
    expect(policy.autoBlameProhibited).toBe(true);

    const startsAt = new Date(Date.now() + 2 * 60 * 60 * 1000);
    const endsAt = new Date(startsAt.getTime() + 8 * 60 * 60 * 1000);
    const deadline = new Date(startsAt.getTime() - 30 * 60 * 1000);

    const created = await workServiceManagement.create(tenantAId, {
      clientCompanyId: companyId,
      employeeId: emp1Id,
      locationId,
      startsAt,
      endsAt,
      acceptanceDeadline: deadline,
    });
    await workServiceManagement.accept(tenantAId, created.id, { source: 'MOBILE_APP' });

    // 1. Bloqueia início precoce (1h antes)
    await expect(
      geofenceService.startService(tenantAId, created.id, {
        employeeId: emp1Id,
        latitude: siteLat,
        longitude: siteLng,
        deviceRecordedAt: new Date(startsAt.getTime() - 60 * 60 * 1000),
      }),
    ).rejects.toThrow(WorkServiceDomainError);

    // 2. Bloqueia início fora da geofence PostGIS (5km longe)
    await expect(
      geofenceService.startService(tenantAId, created.id, {
        employeeId: emp1Id,
        latitude: farLat,
        longitude: farLng,
        deviceRecordedAt: new Date(startsAt.getTime() - 5 * 60 * 1000),
      }),
    ).rejects.toThrow(WorkServiceDomainError);

    // 3. Início válido dentro da geofence com evidência de atraso de transporte e timestamp offline
    const delayTripId = randomUUID();
    const started = await geofenceService.startService(tenantAId, created.id, {
      employeeId: emp1Id,
      latitude: siteLat,
      longitude: siteLng,
      accuracyM: 10,
      deviceRecordedAt: new Date(startsAt.getTime() + 5 * 60 * 1000),
      transportDelayEvidenceTripId: delayTripId,
    });
    expect(started.status).toBe('ACTIVE');
    expect(started.geofenceState).toBe('INSIDE_GEOFENCE');
    expect(started.blameAssigned).toBe(false);

    // 4. Saída de geofence durante ACTIVE -> mantém ACTIVE, muda apenas geofenceState e escalona sem culpa automática
    const exited = await geofenceService.recordGeofenceTransition(tenantAId, created.id, {
      eventType: 'EXIT',
      latitude: farLat,
      longitude: farLng,
      outsideDurationSeconds: 360,
      deviceRecordedAt: new Date(startsAt.getTime() + 2 * 60 * 60 * 1000),
      reason: 'Deslocamento temporário para almoço',
    });
    expect(exited.status).toBe('ACTIVE');
    expect(exited.geofenceState).toBe('OUTSIDE_GEOFENCE');
    expect(exited.escalationLevel).toBe('ESCALATE_CLIENT');
    expect(exited.blameAssigned).toBe(false);

    // 5. Retorno à geofence -> volta a INSIDE_GEOFENCE mantendo ACTIVE
    const returned = await geofenceService.recordGeofenceTransition(tenantAId, created.id, {
      eventType: 'RETURN',
      latitude: siteLat,
      longitude: siteLng,
      deviceRecordedAt: new Date(startsAt.getTime() + 2 * 60 * 60 * 1000 + 600_000),
    });
    expect(returned.status).toBe('ACTIVE');
    expect(returned.geofenceState).toBe('INSIDE_GEOFENCE');

    // 6. Bloqueia encerramento precoce sem exceção admin
    await expect(
      geofenceService.completeServiceExecution(tenantAId, created.id, {
        employeeId: emp1Id,
        latitude: siteLat,
        longitude: siteLng,
        deviceRecordedAt: new Date(endsAt.getTime() - 30 * 60 * 1000),
      }),
    ).rejects.toThrow(WorkServiceDomainError);

    // 7. Encerramento válido dentro da geofence no horário final
    const completed = await geofenceService.completeServiceExecution(tenantAId, created.id, {
      employeeId: emp1Id,
      latitude: siteLat,
      longitude: siteLng,
      deviceRecordedAt: new Date(endsAt.getTime() + 5 * 60 * 1000),
    });
    expect(completed.status).toBe('COMPLETED');

    // 8. Histórico append-only preservado com evidência de atraso de transporte e blameAssigned=false
    const events = await geofenceService.listGeofenceEvents(tenantAId, created.id);
    expect(events.map((e) => e.eventType)).toEqual([
      'START_VALIDATED',
      'EXIT',
      'RETURN',
      'COMPLETE_VALIDATED',
    ]);
    expect(events[0].transportDelayEvidenceTripId).toBe(delayTripId);
    expect(events.every((e) => e.blameAssigned === false)).toBe(true);

    // 9. Isolamento RLS: Tenant B não enxerga eventos de Tenant A
    const eventsTenantB = await geofenceService.listGeofenceEvents(tenantBId, created.id);
    expect(eventsTenantB).toHaveLength(0);
  });
});
