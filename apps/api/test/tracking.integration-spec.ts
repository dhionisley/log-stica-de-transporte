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
import { TrackingDomainError } from '../src/modules/tracking/domain/tracking.types';

const baseConnectionString =
  process.env.TEST_DATABASE_URL ??
  'postgresql://transport:transport@127.0.0.1:5432/transport';

function getDbUrlForDatabase(dbName: string): string {
  const url = new URL(baseConnectionString);
  url.pathname = `/${dbName}`;
  return url.toString();
}

describe('Tracking Sessions & Position Ingestion PostgreSQL PostGIS Integration', () => {
  const adminPool = new Pool({ connectionString: baseConnectionString });
  adminPool.on('error', () => undefined);
  const realMigrationsDir = path.resolve(__dirname, '../../../infrastructure/migrations');

  const testDbName = `test_track_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
  let testPool: Pool;
  let appPool: Pool;
  let tripService: TripManagementService;
  let trackingService: TrackingManagementService;

  let tenantAId: string;
  let tenantBId: string;
  let emp1Id: string;
  let driverId: string;
  let van1Id: string;
  let van2Id: string;
  let tripId: string;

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
    tripService = new TripManagementService(appPool, tripRepo, clientRepo, workforceRepo, vehicleRepo, outboxRepo);
    trackingService = new TrackingManagementService(appPool, new PostgresTrackingRepository(appPool), outboxRepo);

    tenantAId = (await tenantService.provisionTenant({ legalName: 'Track Co A', slug: `trk-a-${Date.now()}` })).id;
    tenantBId = (await tenantService.provisionTenant({ legalName: 'Track Co B', slug: `trk-b-${Date.now()}` })).id;

    const companyId = (
      await clientService.create(tenantAId, {
        legalName: 'Cliente Track SA',
        commercialName: 'Track SA',
        taxId: '33.000.167/0001-01',
      })
    ).id;

    const p1 = await workforceService.createPerson(tenantAId, { fullName: 'Passageiro Track', documentRef: '529.982.247-25' });
    emp1Id = (await workforceService.createEmployee(tenantAId, { personId: p1.id })).id;

    const pDrv = await workforceService.createPerson(tenantAId, { fullName: 'Motorista Track', documentRef: '390.533.447-05' });
    driverId = (
      await workforceService.createDriver(tenantAId, {
        personId: pDrv.id,
        licenseNumber: 'CNH-TRK-01',
        licenseCategory: 'D',
        licenseExpiresAt: new Date(Date.now() + 86400000 * 365),
      })
    ).id;

    van1Id = (
      await vehicleService.create(tenantAId, {
        fleetCode: 'VAN-TRK-1',
        plate: 'TRK1A11',
        category: 'VAN',
        capacity: 15,
      })
    ).id;

    van2Id = (
      await vehicleService.create(tenantAId, {
        fleetCode: 'VAN-TRK-2',
        plate: 'TRK2B22',
        category: 'VAN',
        capacity: 15,
      })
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

  it('enforces active operational context, ingests batches idempotently without outbox spam, and enforces passenger visibility gate + RLS', async () => {
    // 1. Trip ainda PLANNED -> bloqueia abertura de sessão
    await expect(
      trackingService.openSession(tenantAId, {
        subjectType: 'DRIVER',
        subjectId: driverId,
        contextType: 'TRIP',
        contextId: tripId,
        authorizationReason: 'Tentativa prematura',
      }),
    ).rejects.toThrow(TrackingDomainError);

    // 2. Confirma Trip e abre sessão
    await tripService.confirmTrip(tenantAId, tripId);
    const session = await trackingService.openSession(tenantAId, {
      subjectType: 'DRIVER',
      subjectId: driverId,
      contextType: 'TRIP',
      contextId: tripId,
      authorizationReason: 'Monitoramento autorizado de viagem confirmada',
    });
    expect(session.status).toBe('ACTIVE');
    expect(session.vehicleId).toBe(van1Id);

    // 3. Ingestão em lote + deduplicação + sem spam no Outbox
    const pos1 = randomUUID();
    const pos2 = randomUUID();
    const t1 = new Date(Date.now() - 20_000);
    const t2 = new Date(Date.now() - 5_000);

    const outboxBefore = await testPool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM integration.outbox_events WHERE tenant_id = $1`,
      [tenantAId],
    );

    const ingest1 = await trackingService.ingestPositions(tenantAId, {
      sessionId: session.id,
      positions: [
        { positionId: pos1, recordedAtDevice: t1, latitude: -23.551, longitude: -46.631, speedMps: 10 },
        { positionId: pos2, recordedAtDevice: t2, latitude: -23.562, longitude: -46.642, speedMps: 14 },
      ],
    });
    expect(ingest1.accepted).toBe(2);
    expect(ingest1.deduplicated).toBe(0);

    // Retry idempotente do pos1
    const ingestRetry = await trackingService.ingestPositions(tenantAId, {
      sessionId: session.id,
      positions: [
        { positionId: pos1, recordedAtDevice: t1, latitude: -23.551, longitude: -46.631, speedMps: 10 },
      ],
    });
    expect(ingestRetry.accepted).toBe(0);
    expect(ingestRetry.deduplicated).toBe(1);

    // Zero novos eventos de GPS bruto no Outbox
    const outboxAfter = await testPool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM integration.outbox_events WHERE tenant_id = $1`,
      [tenantAId],
    );
    expect(outboxAfter.rows[0].count).toBe(outboxBefore.rows[0].count);

    // Trajetória contém 2 pontos ordenados
    const trajectory = await trackingService.getSessionTrajectory(tenantAId, session.id);
    expect(trajectory.points).toHaveLength(2);
    expect(trajectory.points[1].latitude).toBeCloseTo(-23.562, 3);

    // 4. Gate de visibilidade do passageiro: pode ver van1Id, bloqueado para van2Id
    const paxView = await trackingService.getPassengerCurrentVehiclePosition(tenantAId, emp1Id, van1Id);
    expect(paxView.vehicleId).toBe(van1Id);
    expect(paxView.position?.latitude).toBeCloseTo(-23.562, 3);

    await expect(
      trackingService.getPassengerCurrentVehiclePosition(tenantAId, emp1Id, van2Id),
    ).rejects.toThrow(TrackingDomainError);

    // 5. RLS: Tenant B não enxerga sessão do Tenant A
    await expect(trackingService.getSession(tenantBId, session.id)).rejects.toThrow(TrackingDomainError);

    // 6. Fecha sessão -> novas posições são rejeitadas com TRACKING_CONTEXT_NOT_ACTIVE
    const closed = await trackingService.closeSession(tenantAId, session.id);
    expect(closed.status).toBe('CLOSED');

    await expect(
      trackingService.ingestPositions(tenantAId, {
        sessionId: session.id,
        positions: [
          { positionId: randomUUID(), recordedAtDevice: new Date(), latitude: -23.57, longitude: -46.65 },
        ],
      }),
    ).rejects.toThrow(TrackingDomainError);
  });
});
