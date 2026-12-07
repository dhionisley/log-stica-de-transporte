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
import { PostgresVehicleRepository } from '../src/modules/fleet/infrastructure/postgres-vehicle.repository';
import { VehicleManagementService } from '../src/modules/fleet/application/vehicle-management.service';
import { PostgresTripRepository } from '../src/modules/trips/infrastructure/postgres-trip.repository';
import {
  TripManagementService,
  TripNotFoundError,
} from '../src/modules/trips/application/trip-management.service';
import { TripConfirmationGuardError } from '../src/modules/trips/domain/trip.types';

const baseConnectionString =
  process.env.TEST_DATABASE_URL ??
  'postgresql://transport:transport@127.0.0.1:5432/transport';

function getDbUrlForDatabase(dbName: string): string {
  const url = new URL(baseConnectionString);
  url.pathname = `/${dbName}`;
  return url.toString();
}

describe('Trip Core, Segment Capacity & ConfirmTrip Guards PostgreSQL Integration', () => {
  const adminPool = new Pool({ connectionString: baseConnectionString });
  const realMigrationsDir = path.resolve(__dirname, '../../../infrastructure/migrations');

  const testDbName = `test_trips_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
  let testPool: Pool;
  let appPool: Pool;
  let tenantService: TenantManagementService;
  let clientCompanyService: ClientCompanyManagementService;
  let workforceService: WorkforceManagementService;
  let vehicleService: VehicleManagementService;
  let tripService: TripManagementService;

  let tenantAId: string;
  let tenantBId: string;
  let companyAId: string;
  let emp1Id: string;
  let emp2Id: string;
  let emp3Id: string;
  let validDriverId: string;
  let suspendedDriverId: string;
  let smallCarId: string;
  let vanVehicleId: string;
  let secondVanId: string;

  const stopsInput = [
    {
      sequenceNo: 1,
      stopType: 'PICKUP' as const,
      locationSnapshot: { name: 'Terminal Origem' },
      point: { latitude: -23.5505, longitude: -46.6333 },
    },
    {
      sequenceNo: 2,
      stopType: 'MIXED' as const,
      locationSnapshot: { name: 'Ponto Intermediário' },
      point: { latitude: -23.5700, longitude: -46.6500 },
    },
    {
      sequenceNo: 3,
      stopType: 'DROPOFF' as const,
      locationSnapshot: { name: 'Fábrica Destino' },
      point: { latitude: -23.6000, longitude: -46.6800 },
    },
  ];

  beforeAll(async () => {
    adminPool.on('error', () => undefined);
    await adminPool.query(`CREATE DATABASE ${testDbName}`);
    testPool = new Pool({ connectionString: getDbUrlForDatabase(testDbName), max: 5 });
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

    const vehicleRepo = new PostgresVehicleRepository(appPool);
    vehicleService = new VehicleManagementService(appPool, vehicleRepo, workforceRepo, outboxRepo);

    const tripRepo = new PostgresTripRepository(appPool);
    tripService = new TripManagementService(
      appPool,
      tripRepo,
      clientCompanyRepo,
      workforceRepo,
      vehicleRepo,
      outboxRepo,
    );

    // Tenants
    const tA = await tenantService.provisionTenant({ legalName: 'Trips A', slug: `trips-a-${Date.now()}` });
    tenantAId = tA.id;
    const tB = await tenantService.provisionTenant({ legalName: 'Trips B', slug: `trips-b-${Date.now()}` });
    tenantBId = tB.id;

    // Company
    const comp = await clientCompanyService.create(tenantAId, {
      legalName: 'Indústria Trips Alpha',
      commercialName: 'Trips Alpha',
      taxId: '33.000.167/0001-01',
    });
    companyAId = comp.id;

    // 3 Employees (valid CPFs)
    const p1 = await workforceService.createPerson(tenantAId, { fullName: 'Pass 1', documentRef: '529.982.247-25' });
    emp1Id = (await workforceService.createEmployee(tenantAId, { personId: p1.id })).id;

    const p2 = await workforceService.createPerson(tenantAId, { fullName: 'Pass 2', documentRef: '111.444.777-35' });
    emp2Id = (await workforceService.createEmployee(tenantAId, { personId: p2.id })).id;

    const p3 = await workforceService.createPerson(tenantAId, { fullName: 'Pass 3', documentRef: '390.533.447-05' });
    emp3Id = (await workforceService.createEmployee(tenantAId, { personId: p3.id })).id;

    // Drivers (eligible D & suspended)
    const futureExpiry = new Date(Date.now() + 86400000 * 365);
    const pDrv1 = await workforceService.createPerson(tenantAId, { fullName: 'Motorista Apto', documentRef: '714.287.938-60' });
    validDriverId = (
      await workforceService.createDriver(tenantAId, {
        personId: pDrv1.id,
        licenseNumber: 'CNH-VALID-001',
        licenseCategory: 'D',
        licenseExpiresAt: futureExpiry,
      })
    ).id;

    const pDrv2 = await workforceService.createPerson(tenantAId, { fullName: 'Motorista Suspenso', documentRef: '264.184.530-00' });
    const drv2 = await workforceService.createDriver(tenantAId, {
      personId: pDrv2.id,
      licenseNumber: 'CNH-SUSP-002',
      licenseCategory: 'D',
      licenseExpiresAt: futureExpiry,
    });
    await workforceService.suspendDriver(tenantAId, drv2.id, { reason: 'Suspensão preventiva' });
    suspendedDriverId = drv2.id;

    // Vehicles: small car (capacity 1) and two vans (capacity 2)
    smallCarId = (
      await vehicleService.create(tenantAId, {
        fleetCode: 'CAR-1',
        plate: 'AAA1234',
        category: 'CAR',
        capacity: 1,
      })
    ).id;

    vanVehicleId = (
      await vehicleService.create(tenantAId, {
        fleetCode: 'VAN-1',
        plate: 'BBB2E34',
        category: 'VAN',
        capacity: 2,
      })
    ).id;

    secondVanId = (
      await vehicleService.create(tenantAId, {
        fleetCode: 'VAN-2',
        plate: 'CCC3F45',
        category: 'VAN',
        capacity: 4,
      })
    ).id;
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

  it('blocks impossible trips via ConfirmTrip guards, allows replacement preserving history, and completes lifecycle', async () => {
    const start = new Date(Date.now() + 24 * 60 * 60 * 1000);
    const end = new Date(start.getTime() + 2 * 60 * 60 * 1000);

    // 1. Planejar viagem com 3 passageiros com renovação de assento (pico = 2 lugares por segmento)
    // Trecho 1->2: emp1 + emp2 = 2
    // Trecho 2->3: emp2 + emp3 = 2
    const planned = await tripService.planTrip(tenantAId, {
      clientCompanyId: companyAId,
      plannedStartAt: start,
      plannedEndAt: end,
      driverId: suspendedDriverId,
      vehicleId: smallCarId, // Capacidade 1 -> insuficiente!
      stops: stopsInput,
      passengers: [
        { employeeId: emp1Id, pickupSequenceNo: 1, dropoffSequenceNo: 2 },
        { employeeId: emp2Id, pickupSequenceNo: 1, dropoffSequenceNo: 3 },
        { employeeId: emp3Id, pickupSequenceNo: 2, dropoffSequenceNo: 3 },
      ],
    });

    expect(planned.status).toBe('PLANNED');
    expect(planned.stops).toHaveLength(3);
    expect(planned.passengers).toHaveLength(3);

    // 2. ConfirmTrip bloqueia motorista suspenso (RESOURCE_INELIGIBLE)
    await expect(tripService.confirmTrip(tenantAId, planned.id)).rejects.toThrow(
      TripConfirmationGuardError,
    );

    // 3. Substitui motorista pelo apto (preserva histórico)
    await tripService.assignDriver(tenantAId, planned.id, {
      resourceId: validDriverId,
      reason: 'Substituição de motorista suspenso',
    });

    // 4. ConfirmTrip ainda bloqueia por capacidade por segmento (veículo tem 1 lugar, segmento precisa de 2)
    let caughtError: unknown;
    try {
      await tripService.confirmTrip(tenantAId, planned.id);
    } catch (err) {
      caughtError = err;
    }
    expect(caughtError).toBeInstanceOf(TripConfirmationGuardError);
    expect((caughtError as TripConfirmationGuardError).code).toBe('SEGMENT_CAPACITY_EXCEEDED');

    // 5. Substitui veículo pela Van de 2 lugares (histórico preservado!)
    await tripService.assignVehicle(tenantAId, planned.id, {
      resourceId: vanVehicleId,
      reason: 'Alocação de van compatível com ocupação',
    });

    const history = await tripService.listAssignmentHistory(tenantAId, planned.id);
    expect(history.drivers).toHaveLength(2);
    expect(history.drivers[0].status).toBe('REPLACED');
    expect(history.drivers[0].effectiveTo).toBeDefined();
    expect(history.drivers[1].status).toBe('ACTIVE');

    expect(history.vehicles).toHaveLength(2);
    expect(history.vehicles[0].status).toBe('REPLACED');
    expect(history.vehicles[1].status).toBe('ACTIVE');

    // 6. Agora ConfirmTrip aprova todos os guards!
    const confirmed = await tripService.confirmTrip(tenantAId, planned.id);
    expect(confirmed.status).toBe('CONFIRMED');
    expect(confirmed.segments).toHaveLength(2);
    expect(confirmed.segments?.[0].plannedOccupancy).toBe(2);
    expect(confirmed.segments?.[1].plannedOccupancy).toBe(2);

    // 7. Bloqueio de conflito temporal: outra viagem sobreposta usando o mesmo motorista falha no ConfirmTrip
    const overlappingTrip = await tripService.planTrip(tenantAId, {
      clientCompanyId: companyAId,
      plannedStartAt: new Date(start.getTime() + 30 * 60 * 1000),
      plannedEndAt: new Date(end.getTime() + 30 * 60 * 1000),
      driverId: validDriverId, // Mesmo motorista já confirmado!
      vehicleId: secondVanId,
      stops: stopsInput,
      passengers: [{ employeeId: emp1Id, pickupSequenceNo: 1, dropoffSequenceNo: 3 }],
    });

    let conflictErr: unknown;
    try {
      await tripService.confirmTrip(tenantAId, overlappingTrip.id);
    } catch (err) {
      conflictErr = err;
    }
    expect(conflictErr).toBeInstanceOf(TripConfirmationGuardError);
    expect((conflictErr as TripConfirmationGuardError).code).toBe('DRIVER_TIME_CONFLICT');

    // 8. Ciclo operacional: dispatch -> arrive/complete stops -> complete
    const dispatched = await tripService.dispatchTrip(tenantAId, confirmed.id);
    expect(dispatched.status).toBe('IN_PROGRESS');

    const firstStopId = confirmed.stops![0].id;
    const arrivedStop = await tripService.arriveAtStop(tenantAId, confirmed.id, firstStopId);
    expect(arrivedStop.status).toBe('ARRIVED');
    const completedStop = await tripService.completeStop(tenantAId, confirmed.id, firstStopId);
    expect(completedStop.status).toBe('COMPLETED');

    const completed = await tripService.completeTrip(tenantAId, confirmed.id);
    expect(completed.status).toBe('COMPLETED');

    // 9. Isolamento entre tenants
    await expect(tripService.findById(tenantBId, confirmed.id)).rejects.toThrow(TripNotFoundError);

    // 10. Verifica eventos Outbox
    const outboxRes = await testPool.query<{ event_type: string }>(
      `SELECT event_type FROM integration.outbox_events WHERE aggregate_id = $1`,
      [confirmed.id],
    );
    const events = outboxRes.rows.map((r) => r.event_type);
    expect(events).toEqual(
      expect.arrayContaining([
        'TripPlanned',
        'TripDriverAssigned',
        'TripVehicleAssigned',
        'TripConfirmed',
        'TripDispatched',
        'TripCompleted',
      ]),
    );
  });
});
