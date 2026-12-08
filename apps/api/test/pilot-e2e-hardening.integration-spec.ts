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
import { PostgresPlanningRepository } from '../src/modules/planning/infrastructure/postgres-planning.repository';
import { PostgresOptimizationGovernanceRepository } from '../src/modules/planning/infrastructure/postgres-optimization-governance.repository';
import { HaversineRoutingProviderAdapter } from '../src/modules/planning/infrastructure/haversine-routing-provider.adapter';
import { DeterministicOptimizerAdapter } from '../src/modules/planning/domain/deterministic-optimizer.adapter';
import { OrHeuristicOptimizationSolver } from '../src/modules/planning/domain/or-heuristic-optimization.solver';
import { PlanningManagementService } from '../src/modules/planning/application/planning-management.service';
import { OptimizationEngineService } from '../src/modules/planning/application/optimization-engine.service';
import { PostgresSafetyRepository } from '../src/modules/safety/infrastructure/postgres-safety.repository';
import { SafetyManagementService } from '../src/modules/safety/application/safety-management.service';
import { PostgresContractRepository } from '../src/modules/billing/infrastructure/postgres-contract.repository';
import { ContractManagementService } from '../src/modules/billing/application/contract-management.service';
import { PostgresBillingRepository } from '../src/modules/billing/infrastructure/postgres-billing.repository';
import { BillingCycleService } from '../src/modules/billing/application/billing-cycle.service';
import { PostgresFiscalPaymentsRepository } from '../src/modules/billing/infrastructure/postgres-fiscal-payments.repository';
import { SimulatedNfseFiscalAdapter } from '../src/modules/billing/infrastructure/simulated-nfse-fiscal.adapter';
import { SimulatedPixBoletoPaymentAdapter } from '../src/modules/billing/infrastructure/simulated-pix-boleto-payment.adapter';
import { FiscalAndPaymentsService } from '../src/modules/billing/application/fiscal-and-payments.service';
import { ReportingService } from '../src/modules/integrations-reporting/application/reporting.service';

const baseConnectionString =
  process.env.TEST_DATABASE_URL ??
  'postgresql://transport:transport@127.0.0.1:5432/transport';

function getDbUrlForDatabase(dbName: string): string {
  const url = new URL(baseConnectionString);
  url.pathname = `/${dbName}`;
  return url.toString();
}

describe('Pilot Readiness — Global RLS Audit, SOS Concurrent Load & Full Vertical E2E Gate (M14)', () => {
  const adminPool = new Pool({ connectionString: baseConnectionString });
  adminPool.on('error', () => undefined);
  const realMigrationsDir = path.resolve(__dirname, '../../../infrastructure/migrations');

  const testDbName = `test_pilot_m14_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
  let testPool: Pool;
  let appPool: Pool;

  beforeAll(async () => {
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

  it('verifies 100% of tenant-scoped tables enforce ENABLE + FORCE ROW LEVEL SECURITY with active policies', async () => {
    const missingRlsRes = await testPool.query<{
      schema_name: string;
      table_name: string;
      relrowsecurity: boolean;
      relforcerowsecurity: boolean;
      policy_count: string;
    }>(`
      SELECT
        n.nspname AS schema_name,
        c.relname AS table_name,
        c.relrowsecurity,
        c.relforcerowsecurity,
        (
          SELECT COUNT(*)::text FROM pg_policies p
          WHERE p.schemaname = n.nspname AND p.tablename = c.relname
        ) AS policy_count
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE c.relkind = 'r'
        AND n.nspname IN (
          'platform', 'iam', 'crm', 'workforce', 'fleet', 'service',
          'transport', 'tracking', 'safety', 'billing', 'fiscal',
          'reporting', 'audit', 'integration'
        )
        AND EXISTS (
          SELECT 1 FROM information_schema.columns col
          WHERE col.table_schema = n.nspname
            AND col.table_name = c.relname
            AND col.column_name = 'tenant_id'
        )
      ORDER BY n.nspname, c.relname
    `);

    expect(missingRlsRes.rows.length).toBeGreaterThanOrEqual(45);

    const violations = missingRlsRes.rows.filter(
      (r) => !r.relrowsecurity || !r.relforcerowsecurity || Number(r.policy_count) < 1,
    );
    expect(violations).toEqual([]);
  });

  it('executes full vertical E2E flow (Planning -> Optimization -> Trip -> SOS Burst -> Billing -> Fiscal -> PIX -> KPIs & Portability) with zero cross-tenant leakage', async () => {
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
    const planningRepo = new PostgresPlanningRepository(appPool);
    const govRepo = new PostgresOptimizationGovernanceRepository(appPool);
    const routingProvider = new HaversineRoutingProviderAdapter();
    const planningService = new PlanningManagementService(
      appPool,
      planningRepo,
      tripRepo,
      workforceRepo,
      vehicleRepo,
      new DeterministicOptimizerAdapter(),
      outboxRepo,
    );
    const optEngine = new OptimizationEngineService(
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
    const safetyService = new SafetyManagementService(
      appPool,
      new PostgresSafetyRepository(appPool),
      outboxRepo,
    );
    const contractRepo = new PostgresContractRepository(appPool);
    const contractService = new ContractManagementService(appPool, contractRepo, outboxRepo);
    const billingRepo = new PostgresBillingRepository(appPool);
    const billingService = new BillingCycleService(appPool, contractRepo, billingRepo, outboxRepo);
    const paymentAdapter = new SimulatedPixBoletoPaymentAdapter('pilot-e2e-hmac-key');
    const fiscalPaymentsService = new FiscalAndPaymentsService(
      appPool,
      billingRepo,
      new PostgresFiscalPaymentsRepository(appPool),
      new SimulatedNfseFiscalAdapter(),
      paymentAdapter,
      outboxRepo,
    );
    const reportingService = new ReportingService(appPool, outboxRepo);

    // 1. Provisiona 2 tenants (isolamento estrito)
    const tenantA = await tenantService.provisionTenant({
      legalName: 'Pilot E2E Tenant A',
      slug: `pilot-a-${Date.now()}`,
    });
    const tenantB = await tenantService.provisionTenant({
      legalName: 'Pilot E2E Tenant B',
      slug: `pilot-b-${Date.now()}`,
    });

    // 2. Master data
    const client = await clientService.create(tenantA.id, {
      legalName: 'Contratante Piloto S/A',
      commercialName: 'Piloto',
      taxId: '33.000.167/0001-01',
    });
    const pDrv = await workforceService.createPerson(tenantA.id, {
      fullName: 'Motorista Piloto',
      documentRef: '529.982.247-25',
    });
    await workforceService.createDriver(tenantA.id, {
      personId: pDrv.id,
      licenseNumber: 'CNH-PILOT-01',
      licenseCategory: 'D',
      licenseExpiresAt: new Date('2028-12-31T00:00:00.000Z'),
    });
    const pPax = await workforceService.createPerson(tenantA.id, {
      fullName: 'Passageiro Piloto',
      documentRef: '111.444.777-35',
    });
    const emp = await workforceService.createEmployee(tenantA.id, { personId: pPax.id });
    const van = await vehicleService.create(tenantA.id, {
      fleetCode: 'VAN-PILOT-01',
      plate: 'PLT1A23',
      category: 'VAN',
      capacity: 15,
    });

    // 3. Planeja Trip -> Executa OptimizationEngine -> Aprovação Human-in-the-loop -> Executa Trip
    const trip = await tripService.planTrip(tenantA.id, {
      clientCompanyId: client.id,
      plannedStartAt: new Date('2026-12-10T07:00:00.000Z'),
      plannedEndAt: new Date('2026-12-10T08:00:00.000Z'),
      stops: [
        { sequenceNo: 1, stopType: 'PICKUP', locationSnapshot: { name: 'A' }, point: { latitude: -23.55, longitude: -46.63 } },
        { sequenceNo: 2, stopType: 'DROPOFF', locationSnapshot: { name: 'B' }, point: { latitude: -23.6, longitude: -46.68 } },
      ],
      passengers: [{ employeeId: emp.id, pickupSequenceNo: 1, dropoffSequenceNo: 2 }],
    });

    const optRun = await optEngine.runOptimization(tenantA.id, { tripId: trip.id, mode: 'BATCH' });
    expect(optRun.feasible).toBe(true);
    expect(optRun.recommendations).toHaveLength(1);

    await planningService.approveAndApplyRecommendation(tenantA.id, optRun.recommendations[0].id);
    await tripService.confirmTrip(tenantA.id, trip.id);
    await tripService.dispatchTrip(tenantA.id, trip.id);

    // 4. SOS Concurrent Load & Idempotency Drill (10 eventos únicos + 10 replays em paralelo)
    const uniqueEventIds = Array.from({ length: 10 }, () => randomUUID());
    const burstCalls = [...uniqueEventIds, ...uniqueEventIds].map((clientEventId) =>
      safetyService.triggerSos(tenantA.id, {
        clientEventId,
        initiatorType: 'PASSENGER',
        initiatorId: emp.id,
        tripId: trip.id,
        vehicleId: van.id,
        latitude: -23.57,
        longitude: -46.65,
      }),
    );
    const burstResults = await Promise.all(burstCalls);
    const uniqueCreatedIds = new Set(burstResults.map((r) => r.id));
    expect(uniqueCreatedIds.size).toBe(10);

    await tripService.completeTrip(tenantA.id, trip.id);

    // 5. Contrato -> Ciclo -> Pré-fatura -> Fatura -> NFS-e -> PIX Signed Webhook -> PAID
    const contract = await contractService.createContract(tenantA.id, {
      clientCompanyId: client.id,
      contractNumber: 'CTR-PILOT-2026',
      title: 'Contrato Piloto',
    });
    const ver = await contractService.createContractVersion(tenantA.id, contract.id, {
      validFrom: '2026-12-01T00:00:00.000Z',
      rules: [
        {
          ruleCode: 'TRIP_STD',
          ruleType: 'PER_TRIP',
          priority: 1,
          parameters: { unitPrice: '500.00' },
        },
      ],
    });
    await contractService.activateContractVersion(tenantA.id, contract.id, ver.id);

    const cycle = await billingService.openCycle(tenantA.id, {
      contractId: contract.id,
      periodStart: '2026-12-01T00:00:00.000Z',
      periodEnd: '2027-01-01T00:00:00.000Z',
    });
    const preInv = await billingService.calculatePreInvoice(tenantA.id, cycle.cycle.id);
    expect(preInv.preInvoice.total).toBe('500.0000');

    const inv = await billingService.createInvoiceFromPreInvoice(tenantA.id, preInv.preInvoice.id);
    const nfse = await fiscalPaymentsService.issueFiscalDocument(tenantA.id, inv.invoice.id);
    expect(nfse.document.status).toBe('AUTHORIZED');

    const charge = await fiscalPaymentsService.createCharge(tenantA.id, inv.invoice.id, {
      method: 'PIX',
    });
    const webhookPayload = {
      providerEventId: 'evt_pilot_e2e_paid',
      eventType: 'PAYMENT_CONFIRMED' as const,
      providerTransactionId: 'tx_pilot_e2e_500',
      providerChargeId: charge.providerChargeId!,
      amount: '500.00',
    };
    const rawWebhook = JSON.stringify(webhookPayload);
    const payRes = await fiscalPaymentsService.receivePaymentWebhook(
      tenantA.id,
      rawWebhook,
      paymentAdapter.signPayloadForTesting(rawWebhook),
      webhookPayload,
    );
    expect(payRes.invoiceStatus).toBe('PAID');

    // 6. Refresh de projeções materializadas + Portabilidade LGPD (com RLS zero vazamento para Tenant B)
    const kpis = await reportingService.refreshProjections(tenantA.id, '2026-12-10');
    expect(kpis.operational.tripsCompleted).toBe(1);
    expect(kpis.operational.emergenciesTriggered).toBe(10);
    expect(kpis.financial.billedAmount).toBe('500.0000');
    expect(kpis.financial.receivedAmount).toBe('500.0000');
    expect(kpis.financial.pendingAmount).toBe('0.0000');

    const portA = await reportingService.exportTenantPortabilityBundle(tenantA.id);
    expect(portA.rowCount).toBeGreaterThanOrEqual(5);
    const portB = await reportingService.exportTenantPortabilityBundle(tenantB.id);
    expect(portB.rowCount).toBe(0);
  });
});
