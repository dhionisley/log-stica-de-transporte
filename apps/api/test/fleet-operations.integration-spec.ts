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
import { TripManagementService } from '../src/modules/trips/application/trip-management.service';
import { PostgresFleetOperationsRepository } from '../src/modules/fleet-operations/infrastructure/postgres-fleet-operations.repository';
import { FleetOperationsService } from '../src/modules/fleet-operations/application/fleet-operations.service';
import { FleetOperationsDomainError } from '../src/modules/fleet-operations/domain/fleet-operations.types';

const baseConnectionString =
  process.env.TEST_DATABASE_URL ??
  'postgresql://transport:transport@127.0.0.1:5432/transport';

function getDbUrlForDatabase(dbName: string): string {
  const url = new URL(baseConnectionString);
  url.pathname = `/${dbName}`;
  return url.toString();
}

describe('Fleet Operations (Inspections & Handover) PostgreSQL Integration', () => {
  const adminPool = new Pool({ connectionString: baseConnectionString });
  adminPool.on('error', () => undefined);
  const realMigrationsDir = path.resolve(__dirname, '../../../infrastructure/migrations');

  const testDbName = `test_fops_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
  let testPool: Pool;
  let appPool: Pool;
  let vehicleService: VehicleManagementService;
  let fleetOpsService: FleetOperationsService;

  let tenantAId: string;
  let tenantBId: string;
  let driver1Id: string;
  let driver2Id: string;
  let vehicle1Id: string;
  let vehicle2Id: string;
  let futureTripId: string;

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
    vehicleService = new VehicleManagementService(appPool, vehicleRepo, workforceRepo, outboxRepo);
    const tripRepo = new PostgresTripRepository(appPool);
    const tripService = new TripManagementService(appPool, tripRepo, clientRepo, workforceRepo, vehicleRepo, outboxRepo);
    fleetOpsService = new FleetOperationsService(appPool, new PostgresFleetOperationsRepository(appPool), outboxRepo);

    tenantAId = (await tenantService.provisionTenant({ legalName: 'FleetOps A', slug: `fops-a-${Date.now()}` })).id;
    tenantBId = (await tenantService.provisionTenant({ legalName: 'FleetOps B', slug: `fops-b-${Date.now()}` })).id;

    const companyId = (
      await clientService.create(tenantAId, {
        legalName: 'Cliente FleetOps SA',
        commercialName: 'FleetOps SA',
        taxId: '33.000.167/0001-01',
      })
    ).id;

    const pPax = await workforceService.createPerson(tenantAId, { fullName: 'Pax FO', documentRef: '529.982.247-25' });
    const empId = (await workforceService.createEmployee(tenantAId, { personId: pPax.id })).id;

    const pD1 = await workforceService.createPerson(tenantAId, { fullName: 'Driver 1', documentRef: '111.444.777-35' });
    driver1Id = (
      await workforceService.createDriver(tenantAId, {
        personId: pD1.id,
        licenseNumber: 'CNH-FO-01',
        licenseCategory: 'D',
        licenseExpiresAt: new Date(Date.now() + 86400000 * 365),
      })
    ).id;

    const pD2 = await workforceService.createPerson(tenantAId, { fullName: 'Driver 2', documentRef: '390.533.447-05' });
    driver2Id = (
      await workforceService.createDriver(tenantAId, {
        personId: pD2.id,
        licenseNumber: 'CNH-FO-02',
        licenseCategory: 'D',
        licenseExpiresAt: new Date(Date.now() + 86400000 * 365),
      })
    ).id;

    vehicle1Id = (
      await vehicleService.create(tenantAId, { fleetCode: 'FO-V1', plate: 'FOP1A11', category: 'VAN', capacity: 15 })
    ).id;
    vehicle2Id = (
      await vehicleService.create(tenantAId, { fleetCode: 'FO-V2', plate: 'FOP2B22', category: 'VAN', capacity: 15 })
    ).id;

    const futureStart = new Date(Date.now() + 4 * 60 * 60 * 1000);
    const planned = await tripService.planTrip(tenantAId, {
      clientCompanyId: companyId,
      plannedStartAt: futureStart,
      plannedEndAt: new Date(futureStart.getTime() + 2 * 60 * 60 * 1000),
      stops: [
        { sequenceNo: 1, stopType: 'PICKUP', locationSnapshot: { name: 'A' }, point: { latitude: -23.55, longitude: -46.63 } },
        { sequenceNo: 2, stopType: 'DROPOFF', locationSnapshot: { name: 'B' }, point: { latitude: -23.60, longitude: -46.68 } },
      ],
      passengers: [{ employeeId: empId, pickupSequenceNo: 1, dropoffSequenceNo: 2 }],
    });
    futureTripId = planned.id;
    await tripService.assignDriver(tenantAId, futureTripId, { resourceId: driver1Id });
    await tripService.assignVehicle(tenantAId, futureTripId, { resourceId: vehicle1Id });
    await tripService.confirmTrip(tenantAId, futureTripId);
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

  it('blocks vehicle and flags impacted future trips on critical inspection failure, and preserves non-destructive handover divergences', async () => {
    // 1. Inspeção com falha crítica em vehicle1 -> bloqueia veículo e sinaliza futureTripId
    const crit = await fleetOpsService.submitWeeklyInspection(tenantAId, vehicle1Id, {
      inspectionWeek: '2026-W49',
      driverId: driver1Id,
      odometer: 45200,
      items: [
        { itemCode: 'TIRES', result: 'OK', severity: 'NONE' },
        { itemCode: 'BRAKES', result: 'CRITICAL_FAILURE', severity: 'CRITICAL', notes: 'Pastilha no metal' },
      ],
    });
    expect(crit.status).toBe('FAILED_CRITICAL');
    expect(crit.vehicleBlocked).toBe(true);
    expect(crit.impactedFutureTripIds).toContain(futureTripId);

    const v1After = await vehicleService.findById(tenantAId, vehicle1Id);
    expect(v1After.operationalStatus).toBe('OUT_OF_SERVICE');
    expect(v1After.odometerKm).toBe(45200);

    // 2. Handover em vehicle2 com divergência (combustível + nova avaria) -> preserva ambos registros e NÃO bloqueia vehicle2
    const ho = await fleetOpsService.openHandover(tenantAId, vehicle2Id, {
      outgoingDriverId: driver1Id,
      incomingDriverId: driver2Id,
    });
    expect(ho.status).toBe('OPEN');

    await fleetOpsService.submitOutgoingHandoverRecord(tenantAId, ho.id, {
      driverId: driver1Id,
      odometer: 12000,
      fuelLevel: 90,
      damages: [],
    });

    const completedHo = await fleetOpsService.submitIncomingHandoverRecord(tenantAId, ho.id, {
      driverId: driver2Id,
      odometer: 12002,
      fuelLevel: 65,
      damages: [{ area: 'MIRROR_RIGHT', description: 'Retrovisor arranhado' }],
    });

    expect(completedHo.status).toBe('COMPLETED_WITH_DIVERGENCE');
    expect(completedHo.records).toHaveLength(2);
    expect(completedHo.divergences.map((d) => d.divergenceType)).toEqual([
      'FUEL_LEVEL_MISMATCH',
      'NEW_DAMAGE_REPORTED',
    ]);

    // Divergência não bloqueia veículo automaticamente
    const v2After = await vehicleService.findById(tenantAId, vehicle2Id);
    expect(v2After.operationalStatus).toBe('AVAILABLE');

    // RLS: Tenant B não enxerga handover nem inspeções de Tenant A
    await expect(fleetOpsService.getHandover(tenantBId, ho.id)).rejects.toThrow(FleetOperationsDomainError);
    const inspB = await fleetOpsService.listVehicleInspections(tenantBId, vehicle1Id);
    expect(inspB).toHaveLength(0);
  });
});
