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
import { PostgresContingencyRepository } from '../src/modules/safety/infrastructure/postgres-contingency.repository';
import { ContingencyService } from '../src/modules/safety/application/contingency.service';
import { SafetyDomainError } from '../src/modules/safety/domain/safety.types';

const baseConnectionString =
  process.env.TEST_DATABASE_URL ??
  'postgresql://transport:transport@127.0.0.1:5432/transport';

function getDbUrlForDatabase(dbName: string): string {
  const url = new URL(baseConnectionString);
  url.pathname = `/${dbName}`;
  return url.toString();
}

describe('Breakdown Contingency & Human-in-the-Loop Replanning PostgreSQL Integration', () => {
  const adminPool = new Pool({ connectionString: baseConnectionString });
  adminPool.on('error', () => undefined);
  const realMigrationsDir = path.resolve(__dirname, '../../../infrastructure/migrations');

  const testDbName = `test_cont_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
  let testPool: Pool;
  let appPool: Pool;
  let vehicleService: VehicleManagementService;
  let contingencyService: ContingencyService;

  let tenantAId: string;
  let tenantBId: string;
  let brokenVanId: string;
  let replacementVanId: string;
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
    vehicleService = new VehicleManagementService(appPool, vehicleRepo, workforceRepo, outboxRepo);
    const tripRepo = new PostgresTripRepository(appPool);
    const tripService = new TripManagementService(appPool, tripRepo, clientRepo, workforceRepo, vehicleRepo, outboxRepo);
    contingencyService = new ContingencyService(appPool, new PostgresContingencyRepository(appPool), outboxRepo);

    tenantAId = (await tenantService.provisionTenant({ legalName: 'Cont A', slug: `cont-a-${Date.now()}` })).id;
    tenantBId = (await tenantService.provisionTenant({ legalName: 'Cont B', slug: `cont-b-${Date.now()}` })).id;

    const companyId = (
      await clientService.create(tenantAId, {
        legalName: 'Cliente Cont SA',
        commercialName: 'Cont SA',
        taxId: '33.000.167/0001-01',
      })
    ).id;

    const p1 = await workforceService.createPerson(tenantAId, { fullName: 'Pax Cont 1', documentRef: '529.982.247-25' });
    const emp1Id = (await workforceService.createEmployee(tenantAId, { personId: p1.id })).id;

    const p2 = await workforceService.createPerson(tenantAId, { fullName: 'Pax Cont 2', documentRef: '111.444.777-35' });
    const emp2Id = (await workforceService.createEmployee(tenantAId, { personId: p2.id })).id;

    const pDrv = await workforceService.createPerson(tenantAId, { fullName: 'Drv Cont', documentRef: '390.533.447-05' });
    const driverId = (
      await workforceService.createDriver(tenantAId, {
        personId: pDrv.id,
        licenseNumber: 'CNH-CONT-01',
        licenseCategory: 'D',
        licenseExpiresAt: new Date(Date.now() + 86400000 * 365),
      })
    ).id;

    brokenVanId = (
      await vehicleService.create(tenantAId, { fleetCode: 'CNT-BROKEN', plate: 'CNT1A11', category: 'VAN', capacity: 15 })
    ).id;
    replacementVanId = (
      await vehicleService.create(tenantAId, { fleetCode: 'CNT-BACKUP', plate: 'CNT2B22', category: 'VAN', capacity: 15 })
    ).id;
    // Ônibus grande também disponível -> best-fit deve escolher a van de 15 lugares!
    await vehicleService.create(tenantAId, { fleetCode: 'CNT-BUS', plate: 'CNT3C33', category: 'BUS', capacity: 40 });

    const start = new Date(Date.now() + 60 * 60 * 1000);
    const planned = await tripService.planTrip(tenantAId, {
      clientCompanyId: companyId,
      plannedStartAt: start,
      plannedEndAt: new Date(start.getTime() + 2 * 60 * 60 * 1000),
      stops: [
        { sequenceNo: 1, stopType: 'PICKUP', locationSnapshot: { name: 'A' }, point: { latitude: -23.55, longitude: -46.63 } },
        { sequenceNo: 2, stopType: 'DROPOFF', locationSnapshot: { name: 'B' }, point: { latitude: -23.60, longitude: -46.68 } },
      ],
      passengers: [
        { employeeId: emp1Id, pickupSequenceNo: 1, dropoffSequenceNo: 2 },
        { employeeId: emp2Id, pickupSequenceNo: 1, dropoffSequenceNo: 2 },
      ],
    });
    tripId = planned.id;
    await tripService.assignDriver(tenantAId, tripId, { resourceId: driverId });
    await tripService.assignVehicle(tenantAId, tripId, { resourceId: brokenVanId });
    await tripService.confirmTrip(tenantAId, tripId);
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

  it('recommends best-fit replacement vehicle, enforces human approval, preserves append-only vehicle_assignments history and isolates by RLS', async () => {
    // 1. Gera recomendação de contingência sem mutar a viagem
    const plan = await contingencyService.createBreakdownContingency(tenantAId, { tripId });
    expect(plan.status).toBe('RECOMMENDED');
    expect(plan.strategy).toBe('REPLACE_VEHICLE');
    expect(plan.recommendedAllocations[0].vehicleId).toBe(replacementVanId);

    // 2. Execução sem aprovação humana é bloqueada
    await expect(contingencyService.executePlan(tenantAId, plan.id)).rejects.toThrow(SafetyDomainError);

    // 3. Aprovação humana + execução
    const approved = await contingencyService.approvePlan(tenantAId, plan.id);
    expect(approved.status).toBe('APPROVED');

    const executed = await contingencyService.executePlan(tenantAId, plan.id);
    expect(executed.status).toBe('EXECUTED');

    // Veículo avariado bloqueado como OUT_OF_SERVICE
    const brokenAfter = await vehicleService.findById(tenantAId, brokenVanId);
    expect(brokenAfter.operationalStatus).toBe('OUT_OF_SERVICE');

    // Histórico append-only em transport.vehicle_assignments: 1 REPLACED (broken) + 1 ACTIVE (replacement)
    const assignRes = await testPool.query<{ vehicle_id: string; status: string }>(
      `SELECT vehicle_id, status FROM transport.vehicle_assignments WHERE trip_id = $1 ORDER BY created_at ASC`,
      [tripId],
    );
    expect(assignRes.rows).toHaveLength(2);
    expect(assignRes.rows[0]).toEqual({ vehicle_id: brokenVanId, status: 'REPLACED' });
    expect(assignRes.rows[1]).toEqual({ vehicle_id: replacementVanId, status: 'ACTIVE' });

    // RLS: Tenant B não enxerga plano de contingência do Tenant A
    await expect(contingencyService.getPlan(tenantBId, plan.id)).rejects.toThrow(SafetyDomainError);
  });
});
