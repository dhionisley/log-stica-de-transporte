import * as path from 'node:path';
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
import { PostgresPlanningRepository } from '../src/modules/planning/infrastructure/postgres-planning.repository';
import { DeterministicOptimizerAdapter } from '../src/modules/planning/domain/deterministic-optimizer.adapter';
import { PlanningManagementService } from '../src/modules/planning/application/planning-management.service';
import { StaleRecommendationError } from '../src/modules/planning/domain/planning.types';

const baseConnectionString =
  process.env.TEST_DATABASE_URL ??
  'postgresql://transport:transport@127.0.0.1:5432/transport';

function getDbUrlForDatabase(dbName: string): string {
  const url = new URL(baseConnectionString);
  url.pathname = `/${dbName}`;
  return url.toString();
}

describe('Planning, RoutePlans & Human-in-the-Loop Recommendations PostgreSQL Integration', () => {
  const adminPool = new Pool({ connectionString: baseConnectionString });
  adminPool.on('error', () => undefined);
  const realMigrationsDir = path.resolve(__dirname, '../../../infrastructure/migrations');

  const testDbName = `test_plan_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
  let testPool: Pool;
  let tenantService: TenantManagementService;
  let clientCompanyService: ClientCompanyManagementService;
  let workforceService: WorkforceManagementService;
  let vehicleService: VehicleManagementService;
  let tripService: TripManagementService;
  let planningService: PlanningManagementService;

  let tenantAId: string;
  let companyAId: string;
  let emp1Id: string;
  let emp2Id: string;
  let driverId: string;
  let vanId: string;
  let busId: string;

  const stopsInput = [
    {
      sequenceNo: 1,
      stopType: 'PICKUP' as const,
      locationSnapshot: { name: 'Origem' },
      point: { latitude: -23.5505, longitude: -46.6333 },
    },
    {
      sequenceNo: 2,
      stopType: 'DROPOFF' as const,
      locationSnapshot: { name: 'Destino' },
      point: { latitude: -23.6000, longitude: -46.6800 },
    },
  ];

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

    const tenantRepo = new PostgresTenantRepository();
    const outboxRepo = new PostgresOutboxRepository();
    tenantService = new TenantManagementService(testPool, tenantRepo, outboxRepo);

    const clientCompanyRepo = new PostgresClientCompanyRepository(testPool);
    clientCompanyService = new ClientCompanyManagementService(testPool, clientCompanyRepo, outboxRepo);

    const workforceRepo = new PostgresWorkforceRepository(testPool);
    workforceService = new WorkforceManagementService(testPool, workforceRepo, outboxRepo);

    const vehicleRepo = new PostgresVehicleRepository(testPool);
    vehicleService = new VehicleManagementService(testPool, vehicleRepo, workforceRepo, outboxRepo);

    const tripRepo = new PostgresTripRepository(testPool);
    tripService = new TripManagementService(
      testPool,
      tripRepo,
      clientCompanyRepo,
      workforceRepo,
      vehicleRepo,
      outboxRepo,
    );

    const planningRepo = new PostgresPlanningRepository(testPool);
    const optimizer = new DeterministicOptimizerAdapter();
    planningService = new PlanningManagementService(
      testPool,
      planningRepo,
      tripRepo,
      workforceRepo,
      vehicleRepo,
      optimizer,
      outboxRepo,
    );

    const tenantA = await tenantService.provisionTenant({
      legalName: 'Planning Logistics',
      slug: `plan-a-${Date.now()}`,
    });
    tenantAId = tenantA.id;

    const comp = await clientCompanyService.create(tenantAId, {
      legalName: 'Cliente Planning SA',
      commercialName: 'Planning SA',
      taxId: '33.000.167/0001-01',
    });
    companyAId = comp.id;

    const p1 = await workforceService.createPerson(tenantAId, {
      fullName: 'Pass Planning 1',
      documentRef: '529.982.247-25',
    });
    emp1Id = (await workforceService.createEmployee(tenantAId, { personId: p1.id })).id;

    const p2 = await workforceService.createPerson(tenantAId, {
      fullName: 'Pass Planning 2',
      documentRef: '111.444.777-35',
    });
    emp2Id = (await workforceService.createEmployee(tenantAId, { personId: p2.id })).id;

    const pDrv = await workforceService.createPerson(tenantAId, {
      fullName: 'Motorista Planning',
      documentRef: '390.533.447-05',
    });
    driverId = (
      await workforceService.createDriver(tenantAId, {
        personId: pDrv.id,
        licenseNumber: 'CNH-PLAN-01',
        licenseCategory: 'D',
        licenseExpiresAt: new Date(Date.now() + 86400000 * 365),
      })
    ).id;

    vanId = (
      await vehicleService.create(tenantAId, {
        fleetCode: 'VAN-05',
        plate: 'AAA1234',
        category: 'VAN',
        capacity: 5,
      })
    ).id;

    busId = (
      await vehicleService.create(tenantAId, {
        fleetCode: 'BUS-40',
        plate: 'BBB2E34',
        category: 'BUS',
        capacity: 40,
      })
    ).id;
  });

  afterAll(async () => {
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

  it('preserves route plan history, enforces human-in-the-loop approval and detects STALE state', async () => {
    const start = new Date(Date.now() + 24 * 60 * 60 * 1000);
    const end = new Date(start.getTime() + 2 * 60 * 60 * 1000);

    // 1. Planeja viagem SEM motorista e veículo
    const trip = await tripService.planTrip(tenantAId, {
      clientCompanyId: companyAId,
      plannedStartAt: start,
      plannedEndAt: end,
      stops: stopsInput,
      passengers: [
        { employeeId: emp1Id, pickupSequenceNo: 1, dropoffSequenceNo: 2 },
        { employeeId: emp2Id, pickupSequenceNo: 1, dropoffSequenceNo: 2 },
      ],
    });
    expect(trip.currentDriverAssignmentId).toBeUndefined();
    expect(trip.currentVehicleAssignmentId).toBeUndefined();

    // 2. Gera 2 planos de rota: primeiro vira SUPERSEDED, segundo ACTIVE (com LineString PostGIS)
    const rp1 = await planningService.createRoutePlan(tenantAId, trip.id, {
      provider: 'INTERNAL_DETERMINISTIC',
      distanceMeters: 12000,
      durationSeconds: 1500,
      geometry: [
        { latitude: -23.5505, longitude: -46.6333 },
        { latitude: -23.6000, longitude: -46.6800 },
      ],
    });
    expect(rp1.status).toBe('ACTIVE');

    const rp2 = await planningService.createRoutePlan(tenantAId, trip.id, {
      provider: 'INTERNAL_DETERMINISTIC',
      distanceMeters: 11200,
      durationSeconds: 1380,
      geometry: [
        { latitude: -23.5505, longitude: -46.6333 },
        { latitude: -23.5750, longitude: -46.6550 },
        { latitude: -23.6000, longitude: -46.6800 },
      ],
    });
    expect(rp2.status).toBe('ACTIVE');

    const allPlans = await planningService.listRoutePlans(tenantAId, trip.id);
    expect(allPlans).toHaveLength(2);
    expect(allPlans[0].status).toBe('SUPERSEDED');
    expect(allPlans[1].status).toBe('ACTIVE');
    expect(allPlans[1].geometry).toHaveLength(3);

    // 3. Executa otimizador determinístico: recomenda VAN-05 (best-fit para 2 passageiros)
    // Regra central: recomendação NÃO altera a Trip antes de aprovação humana!
    const run = await planningService.recommendResourcesForTrip(tenantAId, trip.id);
    expect(run.feasible).toBe(true);
    expect(run.recommendations.length).toBeGreaterThanOrEqual(2);
    expect(run.recommendations[0].proposal.driverId).toBe(driverId);
    expect(run.recommendations[0].proposal.vehicleId).toBe(vanId);
    expect(run.recommendations[1].proposal.vehicleId).toBe(busId);

    const tripBeforeApproval = await tripService.findById(tenantAId, trip.id);
    expect(tripBeforeApproval.currentDriverAssignmentId).toBeUndefined();
    expect(tripBeforeApproval.currentVehicleAssignmentId).toBeUndefined();

    // 4. Revisor inicia revisão e aprova a recomendação #1 (VAN-05)
    const rec1Id = run.recommendations[0].id;
    const rec2Id = run.recommendations[1].id;

    const underReview = await planningService.startReview(tenantAId, rec1Id);
    expect(underReview.status).toBe('UNDER_REVIEW');

    const applied = await planningService.approveAndApplyRecommendation(tenantAId, rec1Id, {
      reviewReason: 'Melhor aproveitamento da van',
    });
    expect(applied.recommendation.status).toBe('APPLIED');
    expect(applied.application.status).toBe('SUCCEEDED');

    // Agora Trip possui motorista e veículo alocados e pode ser confirmada!
    const tripAfterApproval = await tripService.findById(tenantAId, trip.id);
    expect(tripAfterApproval.currentDriverAssignmentId).toBeDefined();
    expect(tripAfterApproval.currentVehicleAssignmentId).toBeDefined();
    expect(tripAfterApproval.version).toBeGreaterThan(trip.version);

    const confirmed = await tripService.confirmTrip(tenantAId, trip.id);
    expect(confirmed.status).toBe('CONFIRMED');

    // 5. Proteção STALE: tentar aprovar rec2 (gerada para a versão antiga da Trip) deve ser bloqueado e marcar STALE!
    await expect(
      planningService.approveAndApplyRecommendation(tenantAId, rec2Id),
    ).rejects.toThrow(StaleRecommendationError);

    const rec2Reloaded = await planningService.findRecommendationById(tenantAId, rec2Id);
    expect(rec2Reloaded.status).toBe('STALE');

    // 6. Timeline consolidada da viagem retorna todos os marcos
    const timeline = await planningService.getTripTimeline(tenantAId, trip.id);
    const categories = timeline.map((e) => e.category);
    expect(categories).toEqual(
      expect.arrayContaining([
        'TRIP',
        'ROUTE_PLAN',
        'DRIVER_ASSIGNMENT',
        'VEHICLE_ASSIGNMENT',
        'RECOMMENDATION',
      ]),
    );
  });
});
