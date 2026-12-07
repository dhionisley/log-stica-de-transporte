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
import { PostgresPlanningRepository } from '../src/modules/planning/infrastructure/postgres-planning.repository';
import { PostgresOptimizationGovernanceRepository } from '../src/modules/planning/infrastructure/postgres-optimization-governance.repository';
import { HaversineRoutingProviderAdapter } from '../src/modules/planning/infrastructure/haversine-routing-provider.adapter';
import { DeterministicOptimizerAdapter } from '../src/modules/planning/domain/deterministic-optimizer.adapter';
import { OrHeuristicOptimizationSolver } from '../src/modules/planning/domain/or-heuristic-optimization.solver';
import { PlanningManagementService } from '../src/modules/planning/application/planning-management.service';
import { OptimizationGovernanceService } from '../src/modules/planning/application/optimization-governance.service';
import { OptimizationEngineService } from '../src/modules/planning/application/optimization-engine.service';
import { StaleRecommendationError } from '../src/modules/planning/domain/planning.types';

const baseConnectionString =
  process.env.TEST_DATABASE_URL ??
  'postgresql://transport:transport@127.0.0.1:5432/transport';

function getDbUrlForDatabase(dbName: string): string {
  const url = new URL(baseConnectionString);
  url.pathname = `/${dbName}`;
  return url.toString();
}

describe('Optimization Engine Multi-Mode & Reproducibility PostgreSQL Integration (M10.2)', () => {
  const adminPool = new Pool({ connectionString: baseConnectionString });
  const realMigrationsDir = path.resolve(__dirname, '../../../infrastructure/migrations');

  const testDbName = `test_opteng_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
  let testPool: Pool;
  let appPool: Pool;

  let vehicleService: VehicleManagementService;
  let tripService: TripManagementService;
  let planningService: PlanningManagementService;
  let governanceService: OptimizationGovernanceService;
  let engineService: OptimizationEngineService;

  let tenantAId: string;
  let tenantBId: string;
  let tripId: string;
  let driverId: string;
  let vanId: string;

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

    const outboxRepo = new PostgresOutboxRepository();
    const tenantService = new TenantManagementService(
      appPool,
      new PostgresTenantRepository(),
      outboxRepo,
    );
    const clientRepo = new PostgresClientCompanyRepository(appPool);
    const clientService = new ClientCompanyManagementService(appPool, clientRepo, outboxRepo);
    const workforceRepo = new PostgresWorkforceRepository(appPool);
    const workforceService = new WorkforceManagementService(appPool, workforceRepo, outboxRepo);
    const vehicleRepo = new PostgresVehicleRepository(appPool);
    vehicleService = new VehicleManagementService(appPool, vehicleRepo, workforceRepo, outboxRepo);
    const tripRepo = new PostgresTripRepository(appPool);
    tripService = new TripManagementService(
      appPool,
      tripRepo,
      clientRepo,
      workforceRepo,
      vehicleRepo,
      outboxRepo,
    );
    const planningRepo = new PostgresPlanningRepository(appPool);
    const govRepo = new PostgresOptimizationGovernanceRepository(appPool);
    const routingProvider = new HaversineRoutingProviderAdapter();

    planningService = new PlanningManagementService(
      appPool,
      planningRepo,
      tripRepo,
      workforceRepo,
      vehicleRepo,
      new DeterministicOptimizerAdapter(),
      outboxRepo,
    );
    governanceService = new OptimizationGovernanceService(
      appPool,
      govRepo,
      routingProvider,
      outboxRepo,
    );
    engineService = new OptimizationEngineService(
      appPool,
      planningRepo,
      govRepo,
      tripRepo,
      workforceRepo,
      vehicleRepo,
      routingProvider,
      new OrHeuristicOptimizationSolver(),
      outboxRepo,
    );

    const tenantA = await tenantService.provisionTenant({
      legalName: 'OptEngine Tenant A',
      slug: `opteng-a-${Date.now()}`,
    });
    const tenantB = await tenantService.provisionTenant({
      legalName: 'OptEngine Tenant B',
      slug: `opteng-b-${Date.now()}`,
    });
    tenantAId = tenantA.id;
    tenantBId = tenantB.id;

    const client = await clientService.create(tenantAId, {
      legalName: 'Indústria Alfa',
      commercialName: 'Alfa',
      taxId: '33.000.167/0001-01',
    });

    const personDrv = await workforceService.createPerson(tenantAId, {
      fullName: 'Motorista Otimizador',
      documentRef: '529.982.247-25',
    });
    const drv = await workforceService.createDriver(tenantAId, {
      personId: personDrv.id,
      licenseNumber: 'CNH999001',
      licenseCategory: 'D',
      licenseExpiresAt: new Date('2028-12-31T00:00:00.000Z'),
    });
    driverId = drv.id;

    const personPax = await workforceService.createPerson(tenantAId, {
      fullName: 'Passageiro Otimizador',
      documentRef: '111.444.777-35',
    });
    const emp = await workforceService.createEmployee(tenantAId, {
      personId: personPax.id,
    });

    const van = await vehicleService.create(tenantAId, {
      fleetCode: 'VAN-OPT-1',
      plate: 'OPT1A23',
      category: 'VAN',
      capacity: 12,
    });
    vanId = van.id;

    const trip = await tripService.planTrip(tenantAId, {
      clientCompanyId: client.id,
      plannedStartAt: new Date('2026-12-15T07:00:00.000Z'),
      plannedEndAt: new Date('2026-12-15T08:30:00.000Z'),
      stops: [
        {
          sequenceNo: 1,
          stopType: 'PICKUP',
          locationSnapshot: { name: 'Ponto Origem' },
          point: { latitude: -23.55052, longitude: -46.633308 },
        },
        {
          sequenceNo: 2,
          stopType: 'DROPOFF',
          locationSnapshot: { name: 'Planta Industrial' },
          point: { latitude: -23.59, longitude: -46.68 },
        },
      ],
      passengers: [
        {
          employeeId: emp.id,
          pickupSequenceNo: 1,
          dropoffSequenceNo: 2,
          seatUnits: 4,
        },
      ],
    });
    tripId = trip.id;
  });

  afterAll(async () => {
    if (appPool) await appPool.end();
    if (testPool) await testPool.end();
    await adminPool.query(`
      SELECT pg_terminate_backend(pid)
      FROM pg_stat_activity
      WHERE datname = '${testDbName}' AND pid <> pg_backend_pid();
    `);
    await adminPool.query(`DROP DATABASE IF EXISTS ${testDbName}`);
    await adminPool.end();
  });

  it('runs optimization without mutating Trip, reproduces deterministically after fleet changes, and enforces STALE protection on human approval', async () => {
    await governanceService.createPolicy(tenantAId, {
      policyName: 'DEFAULT',
      activate: true,
      weights: { delay: 5, distance: 1.2, vehicle: 10, change: 4, occupancyGain: 3 },
      stabilityPenalties: { PLANNED: 0, CONFIRMED: 30, DISPATCHED: 100, IN_PROGRESS: 500 },
    });

    const run = await engineService.runOptimization(tenantAId, {
      tripId,
      mode: 'BATCH',
      seed: 1337,
    });

    expect(run.feasible).toBe(true);
    expect(run.status).toBe('FEASIBLE');
    expect(run.policyVersion).toBe(1);
    expect(run.travelTimeMatrixId).toBeDefined();
    expect(run.recommendations).toHaveLength(1);
    expect(run.recommendations[0].proposal.vehicleId).toBe(vanId);
    expect(run.recommendations[0].proposal.driverId).toBe(driverId);

    // OPT-01: O otimizador NÃO mutou a Trip diretamente
    const tripBeforeApproval = await tripService.findById(tenantAId, tripId);
    expect(tripBeforeApproval.currentVehicleAssignmentId).toBeUndefined();
    expect(tripBeforeApproval.currentDriverAssignmentId).toBeUndefined();

    // Mesmo após cadastrar um segundo veículo mais ajustado na frota, reproduzir a run
    // usando o PlanningSnapshot imutável produz o EXATO mesmo hash determinístico (OPT-07)
    const extraVan = await vehicleService.create(tenantAId, {
      fleetCode: 'VAN-OPT-2',
      plate: 'OPT2B34',
      category: 'VAN',
      capacity: 6,
    });
    expect(extraVan.id).toBeDefined();

    const reproduced = await engineService.reproduceRun(tenantAId, run.id);
    expect(reproduced.deterministicMatch).toBe(true);
    expect(reproduced.originalResultHash).toBe(run.resultHash);
    expect(reproduced.reproducedResultHash).toBe(run.resultHash);

    // Tenant B não acessa a run de Tenant A (RLS real)
    await expect(engineService.getRunById(tenantBId, run.id)).rejects.toThrow();

    // Se a Trip for mutada antes da aprovação, approveAndApplyRecommendation marca STALE (OPT-06)
    await tripService.assignVehicle(tenantAId, tripId, { resourceId: extraVan.id });
    await expect(
      planningService.approveAndApplyRecommendation(tenantAId, run.recommendations[0].id),
    ).rejects.toThrow(StaleRecommendationError);

    const staleRec = await planningService.findRecommendationById(
      tenantAId,
      run.recommendations[0].id,
    );
    expect(staleRec.status).toBe('STALE');
  });
});
