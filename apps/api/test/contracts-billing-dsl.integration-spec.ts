import * as path from 'node:path';
import { Pool } from 'pg';
import { createRlsAppPool } from './helpers/rls-test-pool';
import { MigrationRunner } from '../src/tooling/migration-runner';
import { PostgresOutboxRepository } from '../src/modules/outbox/infrastructure/postgres-outbox.repository';
import { PostgresTenantRepository } from '../src/modules/platform/infrastructure/postgres-tenant.repository';
import { TenantManagementService } from '../src/modules/platform/application/tenant-management.service';
import { PostgresClientCompanyRepository } from '../src/modules/clients/infrastructure/postgres-client-company.repository';
import { ClientCompanyManagementService } from '../src/modules/clients/application/client-company-management.service';
import { PostgresContractRepository } from '../src/modules/billing/infrastructure/postgres-contract.repository';
import { ContractManagementService } from '../src/modules/billing/application/contract-management.service';

const baseConnectionString =
  process.env.TEST_DATABASE_URL ??
  'postgresql://transport:transport@127.0.0.1:5432/transport';

function getDbUrlForDatabase(dbName: string): string {
  const url = new URL(baseConnectionString);
  url.pathname = `/${dbName}`;
  return url.toString();
}

describe('Versioned Commercial Contracts & Controlled Billing DSL PostgreSQL Integration (M11.1)', () => {
  const adminPool = new Pool({ connectionString: baseConnectionString });
  const realMigrationsDir = path.resolve(__dirname, '../../../infrastructure/migrations');

  const testDbName = `test_contracts_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
  let testPool: Pool;
  let appPool: Pool;
  let contractService: ContractManagementService;

  let tenantAId: string;
  let tenantBId: string;
  let companyAId: string;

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
    const clientService = new ClientCompanyManagementService(
      appPool,
      new PostgresClientCompanyRepository(appPool),
      outboxRepo,
    );
    contractService = new ContractManagementService(
      appPool,
      new PostgresContractRepository(appPool),
      outboxRepo,
    );

    tenantAId = (
      await tenantService.provisionTenant({
        legalName: 'Contracts Tenant A',
        slug: `cnt-a-${Date.now()}`,
      })
    ).id;
    tenantBId = (
      await tenantService.provisionTenant({
        legalName: 'Contracts Tenant B',
        slug: `cnt-b-${Date.now()}`,
      })
    ).id;

    companyAId = (
      await clientService.create(tenantAId, {
        legalName: 'Fábrica Beta Ltda',
        commercialName: 'Beta',
        taxId: '33.000.167/0001-01',
      })
    ).id;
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

  it('preserves historical pricing when activating a newer contract version and enforces RLS tenant isolation', async () => {
    const contract = await contractService.createContract(tenantAId, {
      clientCompanyId: companyAId,
      contractNumber: 'CTR-2026-001',
      title: 'Fretamento Turno Industrial',
    });

    // Versão 1 vigente a partir de 2026-01-01 (R$ 10,00 por passageiro)
    const v1 = await contractService.createContractVersion(tenantAId, contract.id, {
      validFrom: '2026-01-01T00:00:00.000Z',
      billingCycleType: 'MONTHLY',
      currencyCode: 'BRL',
      rules: [
        {
          ruleCode: 'PAX_V1',
          ruleType: 'PER_PASSENGER',
          priority: 10,
          parameters: { unitPrice: '10.00' },
        },
      ],
    });
    const activatedV1 = await contractService.activateContractVersion(tenantAId, contract.id, v1.id);
    expect(activatedV1.status).toBe('ACTIVE');
    expect(activatedV1.rulesSnapshot).toHaveLength(1);

    // Versão 2 vigente a partir de 2026-06-01 (R$ 15,00 por passageiro)
    const v2 = await contractService.createContractVersion(tenantAId, contract.id, {
      validFrom: '2026-06-01T00:00:00.000Z',
      billingCycleType: 'MONTHLY',
      currencyCode: 'BRL',
      rules: [
        {
          ruleCode: 'PAX_V2',
          ruleType: 'PER_PASSENGER',
          priority: 10,
          parameters: { unitPrice: '15.00' },
        },
      ],
    });
    const activatedV2 = await contractService.activateContractVersion(tenantAId, contract.id, v2.id);
    expect(activatedV2.status).toBe('ACTIVE');

    // Simulação em 2026-03-15 DEVE usar v1 (R$ 10,00 * 10 = R$ 100,00) -> passado inalterado!
    const pastSim = await contractService.simulateBillingFact(tenantAId, contract.id, {
      sourceType: 'TRIP',
      sourceId: '66666666-6666-4666-8666-666666666666',
      occurredAt: new Date('2026-03-15T08:00:00.000Z'),
      clientCompanyId: companyAId,
      vehicleCategory: 'VAN',
      transportedPassengers: 10,
      plannedDistanceKm: '18.00',
      durationMinutes: 40,
    });
    expect(pastSim.versionNumber).toBe(1);
    expect(pastSim.items[0].amount).toBe('100.0000');

    // Simulação em 2026-07-10 DEVE usar v2 (R$ 15,00 * 10 = R$ 150,00)
    const futureSim = await contractService.simulateBillingFact(tenantAId, contract.id, {
      sourceType: 'TRIP',
      sourceId: '77777777-7777-4777-8777-777777777777',
      occurredAt: new Date('2026-07-10T08:00:00.000Z'),
      clientCompanyId: companyAId,
      vehicleCategory: 'VAN',
      transportedPassengers: 10,
      plannedDistanceKm: '18.00',
      durationMinutes: 40,
    });
    expect(futureSim.versionNumber).toBe(2);
    expect(futureSim.items[0].amount).toBe('150.0000');

    // Isolamento RLS real: Tenant B não enxerga contratos de Tenant A
    const listB = await contractService.listContracts(tenantBId);
    expect(listB).toHaveLength(0);
    const effB = await contractService.resolveEffectiveVersion(
      tenantBId,
      contract.id,
      new Date('2026-07-10T08:00:00.000Z'),
    );
    expect(effB).toBeNull();
  });
});
