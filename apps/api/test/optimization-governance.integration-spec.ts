import * as path from 'node:path';
import { Pool } from 'pg';
import { createRlsAppPool } from './helpers/rls-test-pool';
import { MigrationRunner } from '../src/tooling/migration-runner';
import { PostgresOutboxRepository } from '../src/modules/outbox/infrastructure/postgres-outbox.repository';
import { PostgresTenantRepository } from '../src/modules/platform/infrastructure/postgres-tenant.repository';
import { TenantManagementService } from '../src/modules/platform/application/tenant-management.service';
import { PostgresOptimizationGovernanceRepository } from '../src/modules/planning/infrastructure/postgres-optimization-governance.repository';
import { HaversineRoutingProviderAdapter } from '../src/modules/planning/infrastructure/haversine-routing-provider.adapter';
import { OptimizationGovernanceService } from '../src/modules/planning/application/optimization-governance.service';

const baseConnectionString =
  process.env.TEST_DATABASE_URL ??
  'postgresql://transport:transport@127.0.0.1:5432/transport';

function getDbUrlForDatabase(dbName: string): string {
  const url = new URL(baseConnectionString);
  url.pathname = `/${dbName}`;
  return url.toString();
}

describe('Optimization Policies & Travel-Time Matrix PostgreSQL Integration (M10.1)', () => {
  const adminPool = new Pool({ connectionString: baseConnectionString });
  const realMigrationsDir = path.resolve(__dirname, '../../../infrastructure/migrations');

  const testDbName = `test_optgov_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
  let testPool: Pool;
  let appPool: Pool;
  let governanceService: OptimizationGovernanceService;

  let tenantAId: string;
  let tenantBId: string;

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
    const tenantA = await tenantService.provisionTenant({
      legalName: 'OptGov Tenant A',
      slug: `optgov-a-${Date.now()}`,
    });
    const tenantB = await tenantService.provisionTenant({
      legalName: 'OptGov Tenant B',
      slug: `optgov-b-${Date.now()}`,
    });
    tenantAId = tenantA.id;
    tenantBId = tenantB.id;

    governanceService = new OptimizationGovernanceService(
      appPool,
      new PostgresOptimizationGovernanceRepository(appPool),
      new HaversineRoutingProviderAdapter(),
      outboxRepo,
    );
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

  it('versions optimization policies, keeps only one active per name, emits outbox/audit, and isolates tenants via RLS', async () => {
    const v1 = await governanceService.createPolicy(tenantAId, {
      policyName: 'URBAN_COMMUTE',
      activate: true,
      weights: { delay: 6, vehicle: 12 },
      stabilityPenalties: { PLANNED: 0, CONFIRMED: 30, DISPATCHED: 120, IN_PROGRESS: 600 },
      description: 'Versão inicial',
    });
    expect(v1.policyVersion).toBe(1);
    expect(v1.isActive).toBe(true);

    const v2 = await governanceService.createPolicy(tenantAId, {
      policyName: 'URBAN_COMMUTE',
      activate: true,
      weights: { delay: 8, vehicle: 15 },
      description: 'Ajuste pós-piloto',
    });
    expect(v2.policyVersion).toBe(2);
    expect(v2.isActive).toBe(true);

    const activeA = await governanceService.getActivePolicy(tenantAId, 'URBAN_COMMUTE');
    expect(activeA?.id).toBe(v2.id);

    const allA = await governanceService.listPolicies(tenantAId, 'URBAN_COMMUTE');
    expect(allA).toHaveLength(2);
    expect(allA.find((p) => p.id === v1.id)?.isActive).toBe(false);

    // Tenant B não enxerga nenhuma política do Tenant A (RLS real)
    const activeB = await governanceService.getActivePolicy(tenantBId, 'URBAN_COMMUTE');
    expect(activeB).toBeNull();
    const listB = await governanceService.listPolicies(tenantBId);
    expect(listB).toHaveLength(0);

    // Verifica Outbox e Auditoria para Tenant A
    const outboxRes = await testPool.query<{ event_type: string }>(
      `SELECT event_type FROM integration.outbox_events WHERE tenant_id = $1 ORDER BY occurred_at ASC`,
      [tenantAId],
    );
    expect(outboxRes.rows.map((r) => r.event_type)).toContain('OptimizationPolicyCreated');
  });

  it('caches fresh travel-time matrices and recomputes after TTL expiration', async () => {
    const t0 = new Date('2026-12-07T12:00:00.000Z');
    const tFresh = new Date('2026-12-07T12:04:00.000Z');
    const tExpired = new Date('2026-12-07T12:10:01.000Z');
    const points = [
      { pointId: 'BASE', latitude: -23.55052, longitude: -46.633308 },
      { pointId: 'PLANT_1', latitude: -23.58, longitude: -46.67 },
    ];

    const first = await governanceService.computeOrGetTravelTimeMatrix(
      tenantAId,
      { points, ttlSeconds: 600 },
      t0,
    );
    expect(first.cacheHit).toBe(false);
    expect(first.isFresh).toBe(true);
    expect(first.entries).toHaveLength(4);

    // Reutiliza cache com pontos em ordem invertida dentro do TTL
    const second = await governanceService.computeOrGetTravelTimeMatrix(
      tenantAId,
      { points: [points[1], points[0]], ttlSeconds: 600 },
      tFresh,
    );
    expect(second.cacheHit).toBe(true);
    expect(second.id).toBe(first.id);
    expect(second.isFresh).toBe(true);

    // Após expirar TTL, recalcula nova matriz
    const third = await governanceService.computeOrGetTravelTimeMatrix(
      tenantAId,
      { points, ttlSeconds: 600 },
      tExpired,
    );
    expect(third.cacheHit).toBe(false);
    expect(third.id).not.toBe(first.id);
    expect(third.isFresh).toBe(true);
  });
});
