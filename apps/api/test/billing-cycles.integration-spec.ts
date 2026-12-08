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
import { DeterministicOptimizerAdapter } from '../src/modules/planning/domain/deterministic-optimizer.adapter';
import { PlanningManagementService } from '../src/modules/planning/application/planning-management.service';
import { PostgresContractRepository } from '../src/modules/billing/infrastructure/postgres-contract.repository';
import { ContractManagementService } from '../src/modules/billing/application/contract-management.service';
import { PostgresBillingRepository } from '../src/modules/billing/infrastructure/postgres-billing.repository';
import {
  BillingClientAccessDeniedError,
  BillingCycleService,
} from '../src/modules/billing/application/billing-cycle.service';
import { BillingDomainError } from '../src/modules/billing/domain/billing.types';

const baseConnectionString =
  process.env.TEST_DATABASE_URL ??
  'postgresql://transport:transport@127.0.0.1:5432/transport';

function getDbUrlForDatabase(dbName: string): string {
  const url = new URL(baseConnectionString);
  url.pathname = `/${dbName}`;
  return url.toString();
}

describe('Billing Cycles, Pre-Invoices, Disputes & Partial Invoicing PostgreSQL Integration (M11.2)', () => {
  const adminPool = new Pool({ connectionString: baseConnectionString });
  const realMigrationsDir = path.resolve(__dirname, '../../../infrastructure/migrations');

  const testDbName = `test_billing_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
  let testPool: Pool;
  let appPool: Pool;

  let contractService: ContractManagementService;
  let billingService: BillingCycleService;
  let tripService: TripManagementService;

  let tenantAId: string;
  let tenantBId: string;
  let companyAId: string;
  let otherCompanyAId: string;
  let contractId: string;
  let trip1Id: string;
  let trip2Id: string;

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
    const vehicleService = new VehicleManagementService(appPool, vehicleRepo, workforceRepo, outboxRepo);
    const tripRepo = new PostgresTripRepository(appPool);
    tripService = new TripManagementService(
      appPool,
      tripRepo,
      clientRepo,
      workforceRepo,
      vehicleRepo,
      outboxRepo,
    );
    const planningService = new PlanningManagementService(
      appPool,
      new PostgresPlanningRepository(appPool),
      tripRepo,
      workforceRepo,
      vehicleRepo,
      new DeterministicOptimizerAdapter(),
      outboxRepo,
    );
    const contractRepo = new PostgresContractRepository(appPool);
    contractService = new ContractManagementService(appPool, contractRepo, outboxRepo);
    billingService = new BillingCycleService(
      appPool,
      contractRepo,
      new PostgresBillingRepository(appPool),
      outboxRepo,
    );

    tenantAId = (
      await tenantService.provisionTenant({
        legalName: 'Billing Tenant A',
        slug: `bill-a-${Date.now()}`,
      })
    ).id;
    tenantBId = (
      await tenantService.provisionTenant({
        legalName: 'Billing Tenant B',
        slug: `bill-b-${Date.now()}`,
      })
    ).id;

    companyAId = (
      await clientService.create(tenantAId, {
        legalName: 'Contratante Gama S/A',
        commercialName: 'Gama',
        taxId: '33.000.167/0001-01',
      })
    ).id;

    otherCompanyAId = (
      await clientService.create(tenantAId, {
        legalName: 'Outra Empresa Delta Ltda',
        commercialName: 'Delta',
        taxId: '11.222.333/0001-81',
      })
    ).id;

    const pDrv = await workforceService.createPerson(tenantAId, {
      fullName: 'Motorista Billing',
      documentRef: '529.982.247-25',
    });
    const driver = await workforceService.createDriver(tenantAId, {
      personId: pDrv.id,
      licenseNumber: 'CNH-BILL-01',
      licenseCategory: 'D',
      licenseExpiresAt: new Date('2028-12-31T00:00:00.000Z'),
    });

    const p1 = await workforceService.createPerson(tenantAId, {
      fullName: 'Passageiro Billing 1',
      documentRef: '111.444.777-35',
    });
    const emp1 = await workforceService.createEmployee(tenantAId, { personId: p1.id });

    const p2 = await workforceService.createPerson(tenantAId, {
      fullName: 'Passageiro Billing 2',
      documentRef: '390.533.447-05',
    });
    const emp2 = await workforceService.createEmployee(tenantAId, { personId: p2.id });

    const van = await vehicleService.create(tenantAId, {
      fleetCode: 'VAN-BILL-1',
      plate: 'BIL1A23',
      category: 'VAN',
      capacity: 15,
    });

    // Cria contrato com regra composta: R$ 100,00 por viagem + R$ 15,00 por passageiro + R$ 2,00 por km
    const contract = await contractService.createContract(tenantAId, {
      clientCompanyId: companyAId,
      contractNumber: 'CTR-BILL-2026',
      title: 'Fretamento Mensal Gama',
    });
    contractId = contract.id;

    const version = await contractService.createContractVersion(tenantAId, contract.id, {
      validFrom: '2026-12-01T00:00:00.000Z',
      billingCycleType: 'MONTHLY',
      currencyCode: 'BRL',
      rules: [
        {
          ruleCode: 'VAN_COMPOSITE',
          ruleType: 'COMPOSITE',
          priority: 10,
          parameters: {
            description: 'Base viagem + passageiro + km planejado',
            conditions: { vehicleCategories: ['VAN'] },
            components: [
              { componentCode: 'BASE', ruleType: 'PER_TRIP', unitPrice: '100.00' },
              { componentCode: 'PAX', ruleType: 'PER_PASSENGER', unitPrice: '15.00' },
              {
                componentCode: 'KM',
                ruleType: 'PER_KM',
                unitPrice: '2.00',
                conditions: { distanceSource: 'PLANNED' },
              },
            ],
          },
        },
      ],
    });
    await contractService.activateContractVersion(tenantAId, contract.id, version.id);

    // Viagem 1 concluída: 2 passageiros, 10 km -> 100 + 30 + 20 = R$ 150,00
    const t1 = await tripService.planTrip(tenantAId, {
      clientCompanyId: companyAId,
      plannedStartAt: new Date('2026-12-05T07:00:00.000Z'),
      plannedEndAt: new Date('2026-12-05T08:00:00.000Z'),
      driverId: driver.id,
      vehicleId: van.id,
      stops: [
        { sequenceNo: 1, stopType: 'PICKUP', locationSnapshot: { name: 'A' }, point: { latitude: -23.55, longitude: -46.63 } },
        { sequenceNo: 2, stopType: 'DROPOFF', locationSnapshot: { name: 'B' }, point: { latitude: -23.6, longitude: -46.68 } },
      ],
      passengers: [
        { employeeId: emp1.id, pickupSequenceNo: 1, dropoffSequenceNo: 2 },
        { employeeId: emp2.id, pickupSequenceNo: 1, dropoffSequenceNo: 2 },
      ],
    });
    trip1Id = t1.id;
    await planningService.createRoutePlan(tenantAId, t1.id, {
      distanceMeters: 10_000,
      durationSeconds: 1800,
    });
    await tripService.confirmTrip(tenantAId, t1.id);
    await tripService.dispatchTrip(tenantAId, t1.id);
    await tripService.completeTrip(tenantAId, t1.id);

    // Viagem 2 concluída: 1 passageiro, 15 km -> 100 + 15 + 30 = R$ 145,00
    const t2 = await tripService.planTrip(tenantAId, {
      clientCompanyId: companyAId,
      plannedStartAt: new Date('2026-12-06T07:00:00.000Z'),
      plannedEndAt: new Date('2026-12-06T08:00:00.000Z'),
      driverId: driver.id,
      vehicleId: van.id,
      stops: [
        { sequenceNo: 1, stopType: 'PICKUP', locationSnapshot: { name: 'A' }, point: { latitude: -23.55, longitude: -46.63 } },
        { sequenceNo: 2, stopType: 'DROPOFF', locationSnapshot: { name: 'C' }, point: { latitude: -23.62, longitude: -46.7 } },
      ],
      passengers: [{ employeeId: emp1.id, pickupSequenceNo: 1, dropoffSequenceNo: 2 }],
    });
    trip2Id = t2.id;
    await planningService.createRoutePlan(tenantAId, t2.id, {
      distanceMeters: 15_000,
      durationSeconds: 2400,
    });
    await tripService.confirmTrip(tenantAId, t2.id);
    await tripService.dispatchTrip(tenantAId, t2.id);
    await tripService.completeTrip(tenantAId, t2.id);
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

  it('calculates pre-invoice idempotently, enforces multi-company/RLS gates, supports disputes + append-only credit adjustments and partial invoicing without duplicate billing', async () => {
    // 1. Abrir ciclo (idempotente)
    const opened1 = await billingService.openCycle(tenantAId, {
      contractId,
      periodStart: '2026-12-01T00:00:00.000Z',
      periodEnd: '2027-01-01T00:00:00.000Z',
    });
    expect(opened1.created).toBe(true);

    const opened2 = await billingService.openCycle(tenantAId, {
      contractId,
      periodStart: '2026-12-01T00:00:00.000Z',
      periodEnd: '2027-01-01T00:00:00.000Z',
    });
    expect(opened2.created).toBe(false);
    expect(opened2.cycle.id).toBe(opened1.cycle.id);

    // 2. Calcular pré-fatura (1ª execução)
    const calc1 = await billingService.calculatePreInvoice(tenantAId, opened1.cycle.id);
    expect(calc1.items).toHaveLength(2);
    expect(calc1.newlyCreatedItemsCount).toBe(2);
    expect(calc1.preInvoice.subtotal).toBe('295.0000'); // 150 + 145
    expect(calc1.preInvoice.total).toBe('295.0000');

    // Retry idempotente NÃO duplica BillingItems!
    const calc2 = await billingService.calculatePreInvoice(tenantAId, opened1.cycle.id);
    expect(calc2.items).toHaveLength(2);
    expect(calc2.newlyCreatedItemsCount).toBe(0);
    expect(calc2.preInvoice.total).toBe('295.0000');

    // Gate multi-company: outra empresa cliente não acessa a pré-fatura
    await expect(
      billingService.getPreInvoiceDetails(tenantAId, calc1.preInvoice.id, otherCompanyAId),
    ).rejects.toThrow(BillingClientAccessDeniedError);

    // Isolamento RLS real: Tenant B não enxerga a pré-fatura de Tenant A
    await expect(
      billingService.getPreInvoiceDetails(tenantBId, calc1.preInvoice.id),
    ).rejects.toThrow();

    const itemTrip1 = calc1.items.find((i) => i.sourceId === trip1Id)!;
    const itemTrip2 = calc1.items.find((i) => i.sourceId === trip2Id)!;
    expect(itemTrip1.amount).toBe('150.0000');
    expect(itemTrip2.amount).toBe('145.0000');

    // 3. Empresa cliente abre contestação apenas no itemTrip2
    const dispute = await billingService.openDispute(tenantAId, itemTrip2.id, {
      reason: 'Divergência na quilometragem faturada da viagem 2',
      actingClientCompanyId: companyAId,
    });
    expect(dispute.status).toBe('OPEN');

    // 4. Faturamento parcial: fatura SOMENTE o itemTrip1 (não contestado)
    const partialInv = await billingService.createInvoiceFromPreInvoice(
      tenantAId,
      calc1.preInvoice.id,
      { invoiceNumber: 'INV-PARTIAL-01' },
    );
    expect(partialInv.invoice.status).toBe('ISSUED');
    expect(partialInv.invoice.total).toBe('150.0000');
    expect(partialInv.invoiceItems).toHaveLength(1);
    expect(partialInv.invoiceItems[0].billingItemId).toBe(itemTrip1.id);
    expect(partialInv.cycleStatus).toBe('PARTIAL');
    expect(partialInv.remainingDisputedItemsCount).toBe(1);

    // Tentar faturar novamente enquanto itemTrip2 segue DISPUTED não duplica itemTrip1!
    await expect(
      billingService.createInvoiceFromPreInvoice(tenantAId, calc1.preInvoice.id),
    ).rejects.toThrow(BillingDomainError);

    // 5. Resolver contestação como ACCEPTED com crédito append-only de R$ 25,00
    const resolved = await billingService.resolveDispute(tenantAId, dispute.id, {
      decision: 'ACCEPTED',
      resolution: 'Concedido crédito parcial de R$ 25,00 por desvio operacional',
      creditAdjustmentAmount: '25.00',
    });
    expect(resolved.dispute.status).toBe('ACCEPTED');
    expect(resolved.adjustment?.amount).toBe('-25.0000');
    expect(resolved.preInvoice.subtotal).toBe('295.0000'); // Valor original preservado!
    expect(resolved.preInvoice.adjustments).toBe('-25.0000');
    expect(resolved.preInvoice.total).toBe('270.0000');

    // Confirma que a Trip 2 operacional NÃO foi alterada pelo billing/contestação
    const trip2After = await tripService.findById(tenantAId, trip2Id);
    expect(trip2After.status).toBe('COMPLETED');

    // 6. Segunda fatura parcial fatura o itemTrip2 (145,00 - 25,00 crédito = 120,00) e fecha ciclo!
    const secondInv = await billingService.createInvoiceFromPreInvoice(
      tenantAId,
      calc1.preInvoice.id,
      { invoiceNumber: 'INV-PARTIAL-02' },
    );
    expect(secondInv.invoice.subtotal).toBe('145.0000');
    expect(secondInv.invoice.adjustments).toBe('-25.0000');
    expect(secondInv.invoice.total).toBe('120.0000');
    expect(secondInv.cycleStatus).toBe('CLOSED');
    expect(secondInv.remainingDisputedItemsCount).toBe(0);

    // Verifica que o item original itemTrip2 manteve amount = 145.0000 imutável
    const finalDetails = await billingService.getPreInvoiceDetails(
      tenantAId,
      calc1.preInvoice.id,
      companyAId,
    );
    const finalItem2 = finalDetails.items.find((i) => i.id === itemTrip2.id)!;
    expect(finalItem2.amount).toBe('145.0000');
    expect(finalItem2.status).toBe('INVOICED');
    expect(finalDetails.adjustments).toHaveLength(1);
    expect(finalDetails.invoices).toHaveLength(2);
  });
});
