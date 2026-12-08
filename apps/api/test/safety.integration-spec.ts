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
import { PostgresSafetyRepository } from '../src/modules/safety/infrastructure/postgres-safety.repository';
import { SafetyManagementService } from '../src/modules/safety/application/safety-management.service';
import { SafetyDomainError } from '../src/modules/safety/domain/safety.types';

const baseConnectionString =
  process.env.TEST_DATABASE_URL ??
  'postgresql://transport:transport@127.0.0.1:5432/transport';

function getDbUrlForDatabase(dbName: string): string {
  const url = new URL(baseConnectionString);
  url.pathname = `/${dbName}`;
  return url.toString();
}

describe('Safety Occurrences & Emergency SOS PostgreSQL Integration', () => {
  const adminPool = new Pool({ connectionString: baseConnectionString });
  adminPool.on('error', () => undefined);
  const realMigrationsDir = path.resolve(__dirname, '../../../infrastructure/migrations');

  const testDbName = `test_safe_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
  let testPool: Pool;
  let appPool: Pool;
  let safetyService: SafetyManagementService;

  let tenantAId: string;
  let tenantBId: string;
  let emp1Id: string;
  let emp2Id: string;
  let driverId: string;
  let vehicleId: string;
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
    const tripService = new TripManagementService(appPool, tripRepo, clientRepo, workforceRepo, vehicleRepo, outboxRepo);
    safetyService = new SafetyManagementService(appPool, new PostgresSafetyRepository(appPool), outboxRepo);

    tenantAId = (await tenantService.provisionTenant({ legalName: 'Safe A', slug: `safe-a-${Date.now()}` })).id;
    tenantBId = (await tenantService.provisionTenant({ legalName: 'Safe B', slug: `safe-b-${Date.now()}` })).id;

    const companyId = (
      await clientService.create(tenantAId, {
        legalName: 'Cliente Safe SA',
        commercialName: 'Safe SA',
        taxId: '33.000.167/0001-01',
      })
    ).id;

    const p1 = await workforceService.createPerson(tenantAId, { fullName: 'Pax Safe 1', documentRef: '529.982.247-25' });
    emp1Id = (await workforceService.createEmployee(tenantAId, { personId: p1.id })).id;

    const p2 = await workforceService.createPerson(tenantAId, { fullName: 'Pax Safe 2', documentRef: '111.444.777-35' });
    emp2Id = (await workforceService.createEmployee(tenantAId, { personId: p2.id })).id;

    const pDrv = await workforceService.createPerson(tenantAId, { fullName: 'Drv Safe', documentRef: '390.533.447-05' });
    driverId = (
      await workforceService.createDriver(tenantAId, {
        personId: pDrv.id,
        licenseNumber: 'CNH-SAFE-01',
        licenseCategory: 'D',
        licenseExpiresAt: new Date(Date.now() + 86400000 * 365),
      })
    ).id;

    vehicleId = (
      await vehicleService.create(tenantAId, { fleetCode: 'SAF-V1', plate: 'SAF1A11', category: 'VAN', capacity: 15 })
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
      passengers: [
        { employeeId: emp1Id, pickupSequenceNo: 1, dropoffSequenceNo: 2 },
        { employeeId: emp2Id, pickupSequenceNo: 1, dropoffSequenceNo: 2 },
      ],
    });
    tripId = planned.id;
    await tripService.assignDriver(tenantAId, tripId, { resourceId: driverId });
    await tripService.assignVehicle(tenantAId, tripId, { resourceId: vehicleId });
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

  it('handles occurrence lifecycle, idempotent passenger SOS with onboard snapshot & driver notification, resolution guard, and RLS', async () => {
    // 1. Ocorrência OPEN -> IN_ANALYSIS -> RESOLVED -> CLOSED
    const occ = await safetyService.openOccurrence(tenantAId, {
      tripId,
      vehicleId,
      driverId,
      category: 'TRAFFIC_DELAY',
      severity: 'MEDIUM',
      description: 'Interdição parcial na pista expressa',
      latitude: -23.55,
      longitude: -46.63,
    });
    expect(occ.status).toBe('OPEN');
    expect(occ.actions).toHaveLength(1);

    await safetyService.transitionOccurrence(tenantAId, occ.id, 'ACKNOWLEDGE', 'Analisando rota alternativa');
    await safetyService.transitionOccurrence(tenantAId, occ.id, 'RESOLVE', 'Desvio aplicado');
    const closedOcc = await safetyService.transitionOccurrence(tenantAId, occ.id, 'CLOSE', 'Encerrado');
    expect(closedOcc.status).toBe('CLOSED');
    expect(closedOcc.actions).toHaveLength(4);

    // 2. SOS disparado por passageiro em viagem ativa -> snapshot de passageiros + driverNotified=true + retry idempotente
    const sosEventId = randomUUID();
    const sos = await safetyService.triggerSos(tenantAId, {
      clientEventId: sosEventId,
      initiatorType: 'PASSENGER',
      initiatorId: emp1Id,
      tripId,
      vehicleId,
      latitude: -23.56,
      longitude: -46.64,
    });

    expect(sos.status).toBe('ACTIVE');
    expect(sos.priority).toBe('CRITICAL');
    expect(sos.deduplicated).toBe(false);
    expect(sos.driverNotified).toBe(true);
    expect(sos.notifiedDriverId).toBe(driverId);
    expect(sos.passengerSnapshot).toHaveLength(2);

    // Retry idempotente com mesmo clientEventId
    const sosRetry = await safetyService.triggerSos(tenantAId, {
      clientEventId: sosEventId,
      initiatorType: 'PASSENGER',
      initiatorId: emp1Id,
      tripId,
      vehicleId,
    });
    expect(sosRetry.id).toBe(sos.id);
    expect(sosRetry.deduplicated).toBe(true);

    // Bloqueia fechamento sem resolução
    await expect(
      safetyService.transitionEmergency(tenantAId, sos.id, 'CLOSE'),
    ).rejects.toThrow(SafetyDomainError);

    // Acknowledge -> Resolve -> Close preserva todas as ações e snapshot
    await safetyService.transitionEmergency(tenantAId, sos.id, 'ACKNOWLEDGE', 'Central em linha com motorista');
    await safetyService.transitionEmergency(tenantAId, sos.id, 'RESOLVE', 'Atendimento concluído sem feridos');
    const closedSos = await safetyService.transitionEmergency(tenantAId, sos.id, 'CLOSE', 'Registro formal encerrado');
    expect(closedSos.status).toBe('CLOSED');
    expect(closedSos.actions).toHaveLength(4);
    expect(closedSos.passengerSnapshot).toHaveLength(2);

    // RLS: Tenant B não enxerga ocorrência nem emergência de Tenant A
    await expect(safetyService.getOccurrence(tenantBId, occ.id)).rejects.toThrow(SafetyDomainError);
    await expect(safetyService.getEmergency(tenantBId, sos.id)).rejects.toThrow(SafetyDomainError);
  });
});
