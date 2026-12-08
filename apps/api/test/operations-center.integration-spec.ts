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
import { PostgresVehicleRepository } from '../src/modules/fleet/infrastructure/postgres-vehicle.repository';
import { VehicleManagementService } from '../src/modules/fleet/application/vehicle-management.service';
import { PostgresTripRepository } from '../src/modules/trips/infrastructure/postgres-trip.repository';
import { TripManagementService } from '../src/modules/trips/application/trip-management.service';
import { PostgresTrackingRepository } from '../src/modules/tracking/infrastructure/postgres-tracking.repository';
import { TrackingManagementService } from '../src/modules/tracking/application/tracking-management.service';
import { PostgresOperationsCenterRepository } from '../src/modules/operations-center/infrastructure/postgres-operations-center.repository';
import { OperationsCenterService } from '../src/modules/operations-center/application/operations-center.service';
import { RealtimeGatewayService } from '../src/modules/operations-center/application/realtime-gateway.service';
import { OperationsCenterDomainError } from '../src/modules/operations-center/domain/operations-center.types';

const baseConnectionString =
  process.env.TEST_DATABASE_URL ??
  'postgresql://transport:transport@127.0.0.1:5432/transport';

function getDbUrlForDatabase(dbName: string): string {
  const url = new URL(baseConnectionString);
  url.pathname = `/${dbName}`;
  return url.toString();
}

describe('Realtime Gateway & Operations Center PostgreSQL Integration', () => {
  const adminPool = new Pool({ connectionString: baseConnectionString });
  adminPool.on('error', () => undefined);
  const realMigrationsDir = path.resolve(__dirname, '../../../infrastructure/migrations');

  const testDbName = `test_ops_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
  let testPool: Pool;
  let appPool: Pool;
  let trackingService: TrackingManagementService;
  let opsService: OperationsCenterService;
  let realtimeService: RealtimeGatewayService;

  let tenantAId: string;
  let tenantBId: string;
  let emp1Id: string;
  let driverId: string;
  let van1Id: string;
  let van2Id: string;
  let tripId: string;
  let sessionId: string;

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
    const vehicleRepo = new PostgresVehicleRepository(appPool);
    const vehicleService = new VehicleManagementService(appPool, vehicleRepo, workforceRepo, outboxRepo);
    const tripRepo = new PostgresTripRepository(appPool);
    const tripService = new TripManagementService(appPool, tripRepo, clientRepo, workforceRepo, vehicleRepo, outboxRepo);
    trackingService = new TrackingManagementService(appPool, new PostgresTrackingRepository(appPool), outboxRepo);
    const opsRepo = new PostgresOperationsCenterRepository(appPool);
    opsService = new OperationsCenterService(appPool, opsRepo, outboxRepo);
    realtimeService = new RealtimeGatewayService(appPool, opsRepo);

    tenantAId = (await tenantService.provisionTenant({ legalName: 'CCO A', slug: `cco-a-${Date.now()}` })).id;
    tenantBId = (await tenantService.provisionTenant({ legalName: 'CCO B', slug: `cco-b-${Date.now()}` })).id;

    const companyId = (
      await clientService.create(tenantAId, {
        legalName: 'Cliente CCO SA',
        commercialName: 'CCO SA',
        taxId: '33.000.167/0001-01',
      })
    ).id;

    const p1 = await workforceService.createPerson(tenantAId, { fullName: 'Pax CCO', documentRef: '529.982.247-25' });
    emp1Id = (await workforceService.createEmployee(tenantAId, { personId: p1.id })).id;

    const pDrv = await workforceService.createPerson(tenantAId, { fullName: 'Driver CCO', documentRef: '390.533.447-05' });
    driverId = (
      await workforceService.createDriver(tenantAId, {
        personId: pDrv.id,
        licenseNumber: 'CNH-CCO-01',
        licenseCategory: 'D',
        licenseExpiresAt: new Date(Date.now() + 86400000 * 365),
      })
    ).id;

    van1Id = (
      await vehicleService.create(tenantAId, { fleetCode: 'CCO-VAN-1', plate: 'CCO1A11', category: 'VAN', capacity: 15 })
    ).id;
    van2Id = (
      await vehicleService.create(tenantAId, { fleetCode: 'CCO-VAN-2', plate: 'CCO2B22', category: 'VAN', capacity: 15 })
    ).id;

    const start = new Date(Date.now() + 60 * 60 * 1000);
    const planned = await tripService.planTrip(tenantAId, {
      clientCompanyId: companyId,
      plannedStartAt: start,
      plannedEndAt: new Date(start.getTime() + 2 * 60 * 60 * 1000),
      stops: [
        { sequenceNo: 1, stopType: 'PICKUP', locationSnapshot: { name: 'A' }, point: { latitude: -23.55, longitude: -46.63 } },
        { sequenceNo: 2, stopType: 'DROPOFF', locationSnapshot: { name: 'B' }, point: { latitude: -23.60, longitude: -46.68 } },
      ],
      passengers: [{ employeeId: emp1Id, pickupSequenceNo: 1, dropoffSequenceNo: 2 }],
    });
    tripId = planned.id;
    await tripService.assignDriver(tenantAId, tripId, { resourceId: driverId });
    await tripService.assignVehicle(tenantAId, tripId, { resourceId: van1Id });
    await tripService.confirmTrip(tenantAId, tripId);

    const session = await trackingService.openSession(tenantAId, {
      subjectType: 'DRIVER',
      subjectId: driverId,
      contextType: 'TRIP',
      contextId: tripId,
      authorizationReason: 'Monitoramento CCO',
    });
    sessionId = session.id;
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

  it('serves CCO read models, manages semantic alerts lifecycle, enforces realtime authorization and purges expired positions per tenant', async () => {
    const oldServerTime = new Date(Date.now() - 45 * 24 * 60 * 60 * 1000); // 45 dias atrás
    const recentServerTime = new Date();

    await trackingService.ingestPositions(
      tenantAId,
      {
        sessionId,
        positions: [
          { positionId: randomUUID(), recordedAtDevice: oldServerTime, latitude: -23.55, longitude: -46.63 },
        ],
      },
      oldServerTime,
    );
    await trackingService.ingestPositions(
      tenantAId,
      {
        sessionId,
        positions: [
          { positionId: randomUUID(), recordedAtDevice: recentServerTime, latitude: -23.56, longitude: -46.64, speedMps: 15 },
        ],
      },
      recentServerTime,
    );

    // 1. Alertas semânticos OPEN -> ACKNOWLEDGED -> RESOLVED
    const alert = await opsService.openAlert(tenantAId, {
      tripId,
      vehicleId: van1Id,
      alertType: 'ROUTE_DELAY',
      severity: 'CRITICAL',
      evidence: { delayMinutes: 18 },
    });
    expect(alert.status).toBe('OPEN');

    const overview = await opsService.getOverview(tenantAId);
    expect(overview.activeTripsCount).toBe(1);
    expect(overview.trackedVehiclesCount).toBe(1);
    expect(overview.openAlertsCount).toBe(1);
    expect(overview.criticalAlertsCount).toBe(1);

    const fleetMap = await opsService.listFleetMap(tenantAId);
    expect(fleetMap).toHaveLength(2);
    const trackedVan = fleetMap.find((v) => v.vehicleId === van1Id);
    expect(trackedVan?.latitude).toBeCloseTo(-23.56, 2);

    const acked = await opsService.acknowledgeAlert(tenantAId, alert.id);
    expect(acked.status).toBe('ACKNOWLEDGED');
    expect(acked.version).toBe(2);

    const resolved = await opsService.resolveAlert(tenantAId, alert.id, 'Viagem normalizada no trecho');
    expect(resolved.status).toBe('RESOLVED');
    expect(resolved.version).toBe(3);

    // Isolamento RLS: Tenant B não vê alertas nem viagens do Tenant A
    const overviewB = await opsService.getOverview(tenantBId);
    expect(overviewB.activeTripsCount).toBe(0);
    expect(overviewB.openAlertsCount).toBe(0);

    // 2. Autorização Realtime no servidor
    const opSub = await realtimeService.authorizeSubscription(tenantAId, {
      channel: 'operations.overview',
      actorRole: 'OPERATOR',
      actorSubjectId: randomUUID(),
    });
    expect(opSub.authorized).toBe(true);

    // Passageiro pode subscrever van1Id (seu veículo), mas é BLOQUEADO em van2Id e operations.overview
    const paxOwnVehicle = await realtimeService.authorizeSubscription(tenantAId, {
      channel: `vehicle.${van1Id}`,
      actorRole: 'PASSENGER',
      actorSubjectId: emp1Id,
    });
    expect(paxOwnVehicle.authorized).toBe(true);

    await expect(
      realtimeService.authorizeSubscription(tenantAId, {
        channel: `vehicle.${van2Id}`,
        actorRole: 'PASSENGER',
        actorSubjectId: emp1Id,
      }),
    ).rejects.toThrow(OperationsCenterDomainError);

    await expect(
      realtimeService.authorizeSubscription(tenantAId, {
        channel: 'operations.overview',
        actorRole: 'PASSENGER',
        actorSubjectId: emp1Id,
      }),
    ).rejects.toThrow(OperationsCenterDomainError);

    // 3. Expurgo LGPD de posições com janela de 30 dias (remove o ponto de 45 dias, mantém o recente)
    const purgeRes = await opsService.configureAndPurgePositions(tenantAId, 30);
    expect(purgeRes.purgedCount).toBe(1);

    const trajAfterPurge = await trackingService.getSessionTrajectory(tenantAId, sessionId);
    expect(trajAfterPurge.points).toHaveLength(1);
  });
});
