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
import { PostgresTripRepository } from '../src/modules/trips/infrastructure/postgres-trip.repository';
import { TripManagementService } from '../src/modules/trips/application/trip-management.service';
import { PostgresBoardingRepository } from '../src/modules/boarding/infrastructure/postgres-boarding.repository';
import { BoardingManagementService } from '../src/modules/boarding/application/boarding-management.service';
import { BoardingDomainError } from '../src/modules/boarding/domain/boarding.types';

const baseConnectionString =
  process.env.TEST_DATABASE_URL ??
  'postgresql://transport:transport@127.0.0.1:5432/transport';

function getDbUrlForDatabase(dbName: string): string {
  const url = new URL(baseConnectionString);
  url.pathname = `/${dbName}`;
  return url.toString();
}

describe('Boarding, Dropoff, No-Show & Cancellation PostgreSQL Integration', () => {
  const adminPool = new Pool({ connectionString: baseConnectionString });
  adminPool.on('error', () => undefined);
  const realMigrationsDir = path.resolve(__dirname, '../../../infrastructure/migrations');

  const testDbName = `test_board_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
  let testPool: Pool;
  let boardingService: BoardingManagementService;

  let tenantId: string;
  let tp1Id: string;
  let tp2Id: string;
  let tp3Id: string;
  let tp4Id: string;
  let tripStart: Date;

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
    const tripRepo = new PostgresTripRepository(testPool);
    const tripService = new TripManagementService(testPool, tripRepo, clientRepo, workforceRepo, vehicleRepo, outboxRepo);
    boardingService = new BoardingManagementService(testPool, new PostgresBoardingRepository(testPool), outboxRepo);

    tenantId = (await tenantService.provisionTenant({ legalName: 'Boarding Co', slug: `board-${Date.now()}` })).id;
    const companyId = (
      await clientService.create(tenantId, {
        legalName: 'Cliente Boarding SA',
        commercialName: 'Boarding SA',
        taxId: '33.000.167/0001-01',
      })
    ).id;

    const cpfs = ['529.982.247-25', '111.444.777-35', '390.533.447-05', '714.287.938-60'];
    const empIds: string[] = [];
    for (let i = 0; i < cpfs.length; i++) {
      const p = await workforceService.createPerson(tenantId, { fullName: `P${i + 1}`, documentRef: cpfs[i] });
      empIds.push((await workforceService.createEmployee(tenantId, { personId: p.id })).id);
    }

    tripStart = new Date(Date.now() + 2 * 60 * 60 * 1000); // Daqui a 2h
    const planned = await tripService.planTrip(tenantId, {
      clientCompanyId: companyId,
      plannedStartAt: tripStart,
      plannedEndAt: new Date(tripStart.getTime() + 2 * 60 * 60 * 1000),
      stops: [
        { sequenceNo: 1, stopType: 'PICKUP', locationSnapshot: { name: 'A' }, point: { latitude: -23.55, longitude: -46.63 } },
        { sequenceNo: 2, stopType: 'DROPOFF', locationSnapshot: { name: 'B' }, point: { latitude: -23.60, longitude: -46.68 } },
      ],
      passengers: empIds.map((id) => ({ employeeId: id, pickupSequenceNo: 1, dropoffSequenceNo: 2 })),
    });

    [tp1Id, tp2Id, tp3Id, tp4Id] = planned.passengers!.map((p) => p.id);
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

  it('validates dual-confirmation boarding & dropoff in reverse order and releases seat', async () => {
    // Passageiro confirma antes do motorista
    const pFirst = await boardingService.confirmBoarding(tenantId, tp1Id, 'PASSENGER');
    expect(pFirst.state).toBe('PASSENGER_CONFIRMED');

    const validated = await boardingService.confirmBoarding(tenantId, tp1Id, 'DRIVER');
    expect(validated.state).toBe('VALIDATED');

    // Dropoff em dupla confirmação
    const dDriver = await boardingService.confirmDropoff(tenantId, tp1Id, 'DRIVER');
    expect(dDriver.state).toBe('DRIVER_CONFIRMED_DROPOFF');
    const dValid = await boardingService.confirmDropoff(tenantId, tp1Id, 'PASSENGER');
    expect(dValid.state).toBe('VALIDATED_DROPOFF');

    const statusRes = await testPool.query<{ status: string }>(
      `SELECT status FROM transport.trip_passengers WHERE id = $1`,
      [tp1Id],
    );
    expect(statusRes.rows[0].status).toBe('DROPPED_OFF');
  });

  it('handles admin exception + passenger contest, 5m no-show tolerance and 30m cancellation cutoff', async () => {
    // Exceção Admin + Contestação em tp2
    await boardingService.confirmBoarding(tenantId, tp2Id, 'DRIVER');
    const exc = await boardingService.applyBoardingAdminException(tenantId, tp2Id, 'Sem sinal no celular');
    expect(exc.state).toBe('OPERATIONALLY_ACCEPTED_PASSENGER_PENDING');

    const contested = await boardingService.contestBoarding(tenantId, tp2Id, 'Não estava no ônibus');
    expect(contested.boarding.state).toBe('CONTESTED');
    expect(contested.dispute.status).toBe('OPEN');

    // No-show em tp3: bloqueia antes de 5 min, permite após 5 min
    const arrivedAt = new Date();
    await boardingService.startPickupWait(tenantId, tp3Id, arrivedAt);

    await expect(
      boardingService.closePickupWaitAsNoShow(tenantId, tp3Id, 'system', new Date(arrivedAt.getTime() + 120_000)),
    ).rejects.toThrow(BoardingDomainError);

    const noShow = await boardingService.closePickupWaitAsNoShow(
      tenantId,
      tp3Id,
      'system',
      new Date(arrivedAt.getTime() + 305_000),
    );
    expect(noShow.result).toBe('NO_SHOW');
    expect(noShow.toleranceSeconds).toBe(300);

    // Cancelamento em tp4: bloqueia regular com 10 min de antecedência, aprova com 60 min
    await expect(
      boardingService.cancelPassenger(
        tenantId,
        tp4Id,
        'Imprevisto',
        false,
        'system',
        new Date(tripStart.getTime() - 10 * 60_000),
      ),
    ).rejects.toThrow(BoardingDomainError);

    const cancelled = await boardingService.cancelPassenger(
      tenantId,
      tp4Id,
      'Mudança de plano',
      false,
      'system',
      new Date(tripStart.getTime() - 60 * 60_000),
    );
    expect(cancelled.cutoffSnapshotSeconds).toBe(1800);
    expect(cancelled.status).toBe('APPROVED');
  });
});
