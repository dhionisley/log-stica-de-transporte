import * as path from 'node:path';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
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
import { PostgresBoardingRepository } from '../src/modules/boarding/infrastructure/postgres-boarding.repository';
import { BoardingManagementService } from '../src/modules/boarding/application/boarding-management.service';
import { PostgresMobileSyncRepository } from '../src/modules/mobile-sync/infrastructure/postgres-mobile-sync.repository';
import { MobileSyncService } from '../src/modules/mobile-sync/application/mobile-sync.service';

const baseConnectionString =
  process.env.TEST_DATABASE_URL ??
  'postgresql://transport:transport@127.0.0.1:5432/transport';

function getDbUrlForDatabase(dbName: string): string {
  const url = new URL(baseConnectionString);
  url.pathname = `/${dbName}`;
  return url.toString();
}

describe('Mobile Offline Sync Protocol PostgreSQL Integration', () => {
  const adminPool = new Pool({ connectionString: baseConnectionString });
  adminPool.on('error', () => undefined);
  const realMigrationsDir = path.resolve(__dirname, '../../../infrastructure/migrations');

  const testDbName = `test_msync_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
  let testPool: Pool;
  let syncService: MobileSyncService;

  let tenantId: string;
  let driverId: string;
  let emp1Id: string;
  let tp1Id: string;
  let tp2Id: string;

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

    const outboxRepo = new PostgresOutboxRepository();
    const tenantService = new TenantManagementService(testPool, new PostgresTenantRepository(), outboxRepo);
    const clientRepo = new PostgresClientCompanyRepository(testPool);
    const clientService = new ClientCompanyManagementService(testPool, clientRepo, outboxRepo);
    const workforceRepo = new PostgresWorkforceRepository(testPool);
    const workforceService = new WorkforceManagementService(testPool, workforceRepo, outboxRepo);
    const vehicleRepo = new PostgresVehicleRepository(testPool);
    const vehicleService = new VehicleManagementService(testPool, vehicleRepo, workforceRepo, outboxRepo);
    const tripRepo = new PostgresTripRepository(testPool);
    const tripService = new TripManagementService(testPool, tripRepo, clientRepo, workforceRepo, vehicleRepo, outboxRepo);
    const boardingService = new BoardingManagementService(testPool, new PostgresBoardingRepository(testPool), outboxRepo);
    syncService = new MobileSyncService(testPool, new PostgresMobileSyncRepository(testPool), boardingService);

    tenantId = (await tenantService.provisionTenant({ legalName: 'Sync Co', slug: `sync-${Date.now()}` })).id;
    const companyId = (
      await clientService.create(tenantId, {
        legalName: 'Cliente Sync SA',
        commercialName: 'Sync SA',
        taxId: '33.000.167/0001-01',
      })
    ).id;

    const p1 = await workforceService.createPerson(tenantId, { fullName: 'Pax 1', documentRef: '529.982.247-25' });
    emp1Id = (await workforceService.createEmployee(tenantId, { personId: p1.id })).id;

    const p2 = await workforceService.createPerson(tenantId, { fullName: 'Pax 2', documentRef: '111.444.777-35' });
    const emp2Id = (await workforceService.createEmployee(tenantId, { personId: p2.id })).id;

    const pDrv = await workforceService.createPerson(tenantId, { fullName: 'Driver Sync', documentRef: '390.533.447-05' });
    driverId = (
      await workforceService.createDriver(tenantId, {
        personId: pDrv.id,
        licenseNumber: 'CNH-SYNC-01',
        licenseCategory: 'D',
        licenseExpiresAt: new Date(Date.now() + 86400000 * 365),
      })
    ).id;

    const vanId = (
      await vehicleService.create(tenantId, {
        fleetCode: 'VAN-SYNC',
        plate: 'SNC1A23',
        category: 'VAN',
        capacity: 15,
      })
    ).id;

    const tripStart = new Date(Date.now() + 2 * 60 * 60 * 1000);
    const planned = await tripService.planTrip(tenantId, {
      clientCompanyId: companyId,
      plannedStartAt: tripStart,
      plannedEndAt: new Date(tripStart.getTime() + 2 * 60 * 60 * 1000),
      stops: [
        { sequenceNo: 1, stopType: 'PICKUP', locationSnapshot: { name: 'Origem' }, point: { latitude: -23.55, longitude: -46.63 } },
        { sequenceNo: 2, stopType: 'DROPOFF', locationSnapshot: { name: 'Destino' }, point: { latitude: -23.60, longitude: -46.68 } },
      ],
      passengers: [
        { employeeId: emp1Id, pickupSequenceNo: 1, dropoffSequenceNo: 2 },
        { employeeId: emp2Id, pickupSequenceNo: 1, dropoffSequenceNo: 2 },
      ],
    });

    await tripService.assignDriver(tenantId, planned.id, { resourceId: driverId });
    await tripService.assignVehicle(tenantId, planned.id, { resourceId: vanId });

    tp1Id = planned.passengers!.find((p) => p.employeeId === emp1Id)!.id;
    tp2Id = planned.passengers!.find((p) => p.employeeId === emp2Id)!.id;
  });

  afterAll(async () => {
    if (testPool) await testPool.end();
    await adminPool.query(`
      SELECT pg_terminate_backend(pid) FROM pg_stat_activity
      WHERE datname = '${testDbName}' AND pid <> pg_backend_pid();
    `);
    await adminPool.query(`DROP DATABASE IF EXISTS ${testDbName}`);
    await adminPool.end();
  });

  it('returns minimized operation packages for driver and passenger with policy snapshots', async () => {
    const dev = await syncService.registerDevice(tenantId, {
      platform: 'ANDROID',
      appVersion: '1.0.0',
      devicePublicId: 'dev-pub-001',
    });
    expect(dev.status).toBe('ACTIVE');

    const driverPkg = await syncService.getDriverActiveOperation(tenantId, driverId);
    expect(driverPkg.trip).not.toBeNull();
    expect(driverPkg.stops).toHaveLength(2);
    expect(driverPkg.passengers).toHaveLength(2);
    expect(driverPkg.policies.noShowToleranceSeconds).toBe(300);
    expect(driverPkg.policies.passengerCancellationCutoffSeconds).toBe(1800);
    expect(driverPkg.syncCursor.length).toBeGreaterThan(5);

    const paxPkg = await syncService.getPassengerCurrentOperation(tenantId, emp1Id);
    expect(paxPkg.operation).not.toBeNull();
    expect(paxPkg.operation?.tripPassengerId).toBe(tp1Id);
    expect(paxPkg.operation?.boardingState).toBe('WAITING_PICKUP');
    expect('passengers' in paxPkg).toBe(false);
  });

  it('deduplicates retried commands, handles late dual confirmation and isolates partial batch errors', async () => {
    const now = new Date();
    const ev1 = randomUUID();
    const ev2 = randomUUID();

    // Sync offline com passageiro primeiro e motorista 3 min atrasado (ACCEPTED_LATE)
    const batch1 = await syncService.syncBatch(
      tenantId,
      {
        commands: [
          {
            clientEventId: ev1,
            commandType: 'ConfirmPassengerBoarding',
            aggregateType: 'Boarding',
            aggregateId: tp1Id,
            deviceRecordedAt: new Date(now.getTime() - 10_000),
          },
          {
            clientEventId: ev2,
            commandType: 'ConfirmDriverBoarding',
            aggregateType: 'Boarding',
            aggregateId: tp1Id,
            deviceRecordedAt: new Date(now.getTime() - 180_000),
          },
        ],
      },
      now,
    );

    expect(batch1.fullResyncRequired).toBe(false);
    expect(batch1.results[0].status).toBe('APPLIED');
    expect(batch1.results[1].status).toBe('ACCEPTED_LATE');
    expect(batch1.results[1].resolution?.state).toBe('VALIDATED');

    // Retry idempotente do ev1 retorna ALREADY_APPLIED
    const retryBatch = await syncService.syncBatch(
      tenantId,
      {
        lastServerCursor: batch1.nextServerCursor,
        commands: [
          {
            clientEventId: ev1,
            commandType: 'ConfirmPassengerBoarding',
            aggregateType: 'Boarding',
            aggregateId: tp1Id,
            deviceRecordedAt: new Date(now.getTime() - 10_000),
          },
        ],
      },
      now,
    );
    expect(retryBatch.results[0].status).toBe('ALREADY_APPLIED');

    // Lote misto (1 inválido + 1 válido) com cursor inválido => fullResyncRequired=true, válido ainda aplica
    const evBad = randomUUID();
    const evGood = randomUUID();
    const mixed = await syncService.syncBatch(
      tenantId,
      {
        lastServerCursor: 'corrupted-cursor',
        commands: [
          {
            clientEventId: evBad,
            commandType: 'ConfirmDriverBoarding',
            aggregateType: 'Boarding',
            aggregateId: randomUUID(),
            deviceRecordedAt: now,
          },
          {
            clientEventId: evGood,
            commandType: 'StartPickupWait',
            aggregateType: 'PickupWait',
            aggregateId: tp2Id,
            deviceRecordedAt: now,
          },
        ],
      },
      now,
    );
    expect(mixed.fullResyncRequired).toBe(true);
    expect(mixed.results[0].status).toBe('REJECTED');
    expect(mixed.results[1].status).toBe('APPLIED');
  });
});
