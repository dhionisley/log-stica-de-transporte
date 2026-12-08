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
import { PostgresFleetLifecycleRepository } from '../src/modules/fleet-operations/infrastructure/postgres-fleet-lifecycle.repository';
import { FleetLifecycleService } from '../src/modules/fleet-operations/application/fleet-lifecycle.service';

const baseConnectionString =
  process.env.TEST_DATABASE_URL ??
  'postgresql://transport:transport@127.0.0.1:5432/transport';

function getDbUrlForDatabase(dbName: string): string {
  const url = new URL(baseConnectionString);
  url.pathname = `/${dbName}`;
  return url.toString();
}

describe('Fleet Lifecycle (Refueling, Maintenance & Document Compliance) PostgreSQL Integration', () => {
  const adminPool = new Pool({ connectionString: baseConnectionString });
  adminPool.on('error', () => undefined);
  const realMigrationsDir = path.resolve(__dirname, '../../../infrastructure/migrations');

  const testDbName = `test_flife_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
  let testPool: Pool;
  let appPool: Pool;
  let vehicleService: VehicleManagementService;
  let lifecycleService: FleetLifecycleService;

  let tenantAId: string;
  let tenantBId: string;
  let driverId: string;
  let vehicleId: string;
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
    lifecycleService = new FleetLifecycleService(appPool, new PostgresFleetLifecycleRepository(appPool), outboxRepo);

    tenantAId = (await tenantService.provisionTenant({ legalName: 'FLife A', slug: `fl-a-${Date.now()}` })).id;
    tenantBId = (await tenantService.provisionTenant({ legalName: 'FLife B', slug: `fl-b-${Date.now()}` })).id;

    const companyId = (
      await clientService.create(tenantAId, {
        legalName: 'Cliente FLife SA',
        commercialName: 'FLife SA',
        taxId: '33.000.167/0001-01',
      })
    ).id;

    const pPax = await workforceService.createPerson(tenantAId, { fullName: 'Pax FL', documentRef: '529.982.247-25' });
    const empId = (await workforceService.createEmployee(tenantAId, { personId: pPax.id })).id;

    const pDrv = await workforceService.createPerson(tenantAId, { fullName: 'Drv FL', documentRef: '390.533.447-05' });
    driverId = (
      await workforceService.createDriver(tenantAId, {
        personId: pDrv.id,
        licenseNumber: 'CNH-FL-01',
        licenseCategory: 'D',
        licenseExpiresAt: new Date(Date.now() + 86400000 * 365),
      })
    ).id;

    vehicleId = (
      await vehicleService.create(tenantAId, { fleetCode: 'FL-V1', plate: 'FLF1A11', category: 'VAN', capacity: 15 })
    ).id;

    const start = new Date(Date.now() + 5 * 60 * 60 * 1000);
    const planned = await tripService.planTrip(tenantAId, {
      clientCompanyId: companyId,
      plannedStartAt: start,
      plannedEndAt: new Date(start.getTime() + 2 * 60 * 60 * 1000),
      stops: [
        { sequenceNo: 1, stopType: 'PICKUP', locationSnapshot: { name: 'A' }, point: { latitude: -23.55, longitude: -46.63 } },
        { sequenceNo: 2, stopType: 'DROPOFF', locationSnapshot: { name: 'B' }, point: { latitude: -23.60, longitude: -46.68 } },
      ],
      passengers: [{ employeeId: empId, pickupSequenceNo: 1, dropoffSequenceNo: 2 }],
    });
    futureTripId = planned.id;
    await tripService.assignDriver(tenantAId, futureTripId, { resourceId: driverId });
    await tripService.assignVehicle(tenantAId, futureTripId, { resourceId: vehicleId });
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

  it('tracks refueling + odometer anomalies, maintenance costs projection, and document expiry auto-block with RLS', async () => {
    // 1. Abastecimento válido avança odômetro
    const r1 = await lifecycleService.recordRefueling(tenantAId, vehicleId, {
      driverId,
      liters: '40.500',
      totalAmount: '240.2500',
      odometer: 10000,
      supplierName: 'Posto Rodovia',
      latitude: -23.55,
      longitude: -46.63,
    });
    expect(r1.odometerAnomaly).toBe(false);
    expect(r1.status).toBe('PENDING_REVIEW');

    // 2. Abastecimento com regressão de odômetro -> FLAGGED + odometerAnomaly=true sem regredir vehicle.odometer_km
    const r2 = await lifecycleService.recordRefueling(tenantAId, vehicleId, {
      driverId,
      liters: '10.000',
      totalAmount: '59.7500',
      odometer: 9500,
    });
    expect(r2.odometerAnomaly).toBe(true);
    expect(r2.status).toBe('FLAGGED');
    const vOdo = await vehicleService.findById(tenantAId, vehicleId);
    expect(vOdo.odometerKm).toBe(10000);

    // 3. Plano + evento de manutenção preventiva concluído com custo
    const plan = await lifecycleService.createMaintenancePlan(tenantAId, vehicleId, {
      name: 'Revisão 10.000 km',
      mileageInterval: 10000,
      timeIntervalDays: 180,
    });
    const ev = await lifecycleService.createMaintenanceEvent(tenantAId, {
      vehicleId,
      maintenancePlanId: plan.id,
      eventType: 'PREVENTIVE',
      putVehicleInMaintenance: true,
    });
    expect((await vehicleService.findById(tenantAId, vehicleId)).operationalStatus).toBe('IN_MAINTENANCE');

    await lifecycleService.completeMaintenanceEvent(tenantAId, ev.id, {
      odometer: 10050,
      costAmount: '500.0000',
      notes: 'Troca de óleo e filtros',
      releaseVehicleToAvailable: true,
    });
    expect((await vehicleService.findById(tenantAId, vehicleId)).operationalStatus).toBe('AVAILABLE');

    // 4. Projeção exata de custos (240.25 + 59.75 = 300.00 fuel + 500.00 maint = 800.0000 total)
    const summary = await lifecycleService.getVehicleMaintenanceAndCosts(tenantAId, vehicleId);
    expect(summary.costProjection.fuelCost).toBe('300.0000');
    expect(summary.costProjection.maintenanceCost).toBe('500.0000');
    expect(summary.costProjection.totalCost).toBe('800.0000');
    expect(summary.costProjection.totalLiters).toBe('50.500');

    // 5. Política de compliance documental + documento vencido -> auto-block OUT_OF_SERVICE + sinaliza futureTripId
    await lifecycleService.configureDocumentAlertPolicy(tenantAId, {
      documentScope: 'VEHICLE',
      documentType: 'CRLV',
      daysBefore: [30, 15, 7],
      autoBlockOnExpiry: true,
    });

    await vehicleService.attachDocument(tenantAId, vehicleId, {
      documentType: 'CRLV',
      documentNumber: 'CRLV-2025-001',
      expiresAt: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString(),
    });

    const evalRes = await lifecycleService.evaluateDocumentExpiry(tenantAId);
    expect(evalRes.expiredCount).toBe(1);
    expect(evalRes.findings[0].vehicleBlocked).toBe(true);
    expect(evalRes.findings[0].impactedFutureTripIds).toContain(futureTripId);
    expect((await vehicleService.findById(tenantAId, vehicleId)).operationalStatus).toBe('OUT_OF_SERVICE');

    // 6. RLS: Tenant B não enxerga abastecimentos nem documentos de Tenant A
    const refuelsB = await lifecycleService.listRefuelings(tenantBId, vehicleId);
    expect(refuelsB).toHaveLength(0);
    const evalB = await lifecycleService.evaluateDocumentExpiry(tenantBId);
    expect(evalB.totalDocuments).toBe(0);
  });
});
