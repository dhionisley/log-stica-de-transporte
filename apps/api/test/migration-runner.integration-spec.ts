import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { Pool } from 'pg';
import {
  calculateChecksum,
  MigrationRunner,
} from '../src/tooling/migration-runner';

const baseConnectionString =
  process.env.TEST_DATABASE_URL ??
  'postgresql://transport:transport@127.0.0.1:5432/transport';

function getDbUrlForDatabase(dbName: string): string {
  const url = new URL(baseConnectionString);
  url.pathname = `/${dbName}`;
  return url.toString();
}

describe('MigrationRunner Integration', () => {
  const adminPool = new Pool({ connectionString: baseConnectionString });
  adminPool.on('error', () => undefined);
  const realMigrationsDir = path.resolve(
    __dirname,
    '../../../infrastructure/migrations',
  );

  const testDbName = `test_migrate_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
  let testPool: Pool;

  beforeAll(async () => {
    await adminPool.query(`CREATE DATABASE ${testDbName}`);
    testPool = new Pool({ connectionString: getDbUrlForDatabase(testDbName) });
    testPool.on('error', () => undefined);
  });

  afterAll(async () => {
    if (testPool) {
      await testPool.end();
    }
    // Força desconexões do banco temporário antes de dropar
    await adminPool.query(`
      SELECT pg_terminate_backend(pid)
      FROM pg_stat_activity
      WHERE datname = '${testDbName}' AND pid <> pg_backend_pid();
    `);
    await adminPool.query(`DROP DATABASE IF EXISTS ${testDbName}`);
    await adminPool.end();
  });

  it('applies migrations to a clean database and tracks them in platform.schema_migrations', async () => {
    const runner = new MigrationRunner(testPool, {
      log: () => undefined,
      warn: () => undefined,
      error: () => undefined,
    });

    const result = await runner.run(realMigrationsDir);

    expect(result.appliedCount).toBeGreaterThanOrEqual(1);
    expect(result.appliedMigrations).toContain('0001_foundation.sql');

    const expectedFiles = fs
      .readdirSync(realMigrationsDir)
      .filter((f) => f.endsWith('.sql'));

    const checkRes = await testPool.query<{ name: string; checksum: string }>(
      'SELECT name, checksum FROM platform.schema_migrations ORDER BY name',
    );
    expect(checkRes.rows).toHaveLength(expectedFiles.length);

    const appliedNames = checkRes.rows.map((r) => r.name);
    expect(appliedNames).toContain('0001_foundation.sql');

    const expectedChecksum = calculateChecksum(
      fs.readFileSync(path.join(realMigrationsDir, '0001_foundation.sql'), 'utf8'),
    );
    expect(checkRes.rows[0].checksum).toBe(expectedChecksum);

    // Confirma que as tabelas do schema foram de fato criadas
    const tablesRes = await testPool.query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables WHERE table_schema = 'platform'`,
    );
    const tableNames = tablesRes.rows.map((r) => r.table_name);
    expect(tableNames).toContain('tenants');
    expect(tableNames).toContain('schema_migrations');
    expect(tableNames).toContain('plans');
    expect(tableNames).toContain('plan_features');
    expect(tableNames).toContain('subscriptions');

    const iamTablesRes = await testPool.query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables WHERE table_schema = 'iam'`,
    );
    const iamTableNames = iamTablesRes.rows.map((r) => r.table_name);
    expect(iamTableNames).toContain('users');
    expect(iamTableNames).toContain('permissions');
    expect(iamTableNames).toContain('permission_profiles');
    expect(iamTableNames).toContain('permission_profile_permissions');
    expect(iamTableNames).toContain('user_profile_assignments');
    expect(iamTableNames).toContain('user_credentials');
    expect(iamTableNames).toContain('sessions');
    expect(iamTableNames).toContain('mfa_methods');

    const crmTablesRes = await testPool.query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables WHERE table_schema = 'crm'`,
    );
    const crmTableNames = crmTablesRes.rows.map((r) => r.table_name);
    expect(crmTableNames).toContain('client_companies');
    expect(crmTableNames).toContain('company_users');
    expect(crmTableNames).toContain('contracts');
    expect(crmTableNames).toContain('contract_versions');
    expect(crmTableNames).toContain('billing_rules');

    const workforceTablesRes = await testPool.query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables WHERE table_schema = 'workforce'`,
    );
    const workforceTableNames = workforceTablesRes.rows.map((r) => r.table_name);
    expect(workforceTableNames).toContain('people');
    expect(workforceTableNames).toContain('employees');
    expect(workforceTableNames).toContain('company_employments');
    expect(workforceTableNames).toContain('provisional_transport_authorizations');
    expect(workforceTableNames).toContain('drivers');
    expect(workforceTableNames).toContain('driver_documents');
    expect(workforceTableNames).toContain('driver_eligibilities');

    const fleetTablesRes = await testPool.query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables WHERE table_schema = 'fleet'`,
    );
    const fleetTableNames = fleetTablesRes.rows.map((r) => r.table_name);
    expect(fleetTableNames).toContain('vehicles');
    expect(fleetTableNames).toContain('vehicle_documents');
    expect(fleetTableNames).toContain('vehicle_inspections');
    expect(fleetTableNames).toContain('inspection_items');
    expect(fleetTableNames).toContain('inspection_evidence');
    expect(fleetTableNames).toContain('vehicle_handovers');
    expect(fleetTableNames).toContain('handover_records');
    expect(fleetTableNames).toContain('handover_divergences');
    expect(fleetTableNames).toContain('refuelings');
    expect(fleetTableNames).toContain('maintenance_plans');
    expect(fleetTableNames).toContain('maintenance_events');
    expect(fleetTableNames).toContain('document_alert_policies');

    const serviceTablesRes = await testPool.query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables WHERE table_schema = 'service'`,
    );
    const serviceTableNames = serviceTablesRes.rows.map((r) => r.table_name);
    expect(serviceTableNames).toContain('service_locations');
    expect(serviceTableNames).toContain('work_services');
    expect(serviceTableNames).toContain('service_acceptances');
    expect(serviceTableNames).toContain('withdrawal_requests');
    expect(serviceTableNames).toContain('service_attendance');
    expect(serviceTableNames).toContain('geofence_events');
    expect(serviceTableNames).toContain('geofence_escalation_policies');

    const transportTablesRes = await testPool.query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables WHERE table_schema = 'transport'`,
    );
    const transportTableNames = transportTablesRes.rows.map((r) => r.table_name);
    expect(transportTableNames).toContain('transport_requests');
    expect(transportTableNames).toContain('transport_request_versions');
    expect(transportTableNames).toContain('requested_passengers');
    expect(transportTableNames).toContain('request_version_changes');
    expect(transportTableNames).toContain('trips');
    expect(transportTableNames).toContain('trip_stops');
    expect(transportTableNames).toContain('trip_passengers');
    expect(transportTableNames).toContain('driver_assignments');
    expect(transportTableNames).toContain('vehicle_assignments');
    expect(transportTableNames).toContain('trip_segment_capacity');
    expect(transportTableNames).toContain('planning_snapshots');
    expect(transportTableNames).toContain('route_plans');
    expect(transportTableNames).toContain('optimization_recommendations');
    expect(transportTableNames).toContain('recommendation_applications');
    expect(transportTableNames).toContain('optimization_policies');
    expect(transportTableNames).toContain('travel_time_matrices');
    expect(transportTableNames).toContain('optimization_runs');
    expect(transportTableNames).toContain('boardings');
    expect(transportTableNames).toContain('boarding_events');
    expect(transportTableNames).toContain('boarding_disputes');
    expect(transportTableNames).toContain('pickup_waits');
    expect(transportTableNames).toContain('passenger_cancellations');
    expect(transportTableNames).toContain('dropoffs');
    expect(transportTableNames).toContain('dropoff_events');

    const integrationTablesRes = await testPool.query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables WHERE table_schema = 'integration'`,
    );
    const integrationTableNames = integrationTablesRes.rows.map((r) => r.table_name);
    expect(integrationTableNames).toContain('outbox_events');
    expect(integrationTableNames).toContain('inbox_messages');
    expect(integrationTableNames).toContain('mobile_devices');
    expect(integrationTableNames).toContain('mobile_commands');
    expect(integrationTableNames).toContain('api_keys');
    expect(integrationTableNames).toContain('webhook_subscriptions');
    expect(integrationTableNames).toContain('webhook_deliveries');
    expect(integrationTableNames).toContain('notification_intents');

    const trackingTablesRes = await testPool.query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables WHERE table_schema = 'tracking'`,
    );
    const trackingTableNames = trackingTablesRes.rows.map((r) => r.table_name);
    expect(trackingTableNames).toContain('operational_tracking_sessions');
    expect(trackingTableNames).toContain('position_events');
    expect(trackingTableNames).toContain('current_positions');
    expect(trackingTableNames).toContain('operational_alerts');
    expect(trackingTableNames).toContain('retention_policies');

    const safetyTablesRes = await testPool.query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables WHERE table_schema = 'safety'`,
    );
    const safetyTableNames = safetyTablesRes.rows.map((r) => r.table_name);
    expect(safetyTableNames).toContain('occurrences');
    expect(safetyTableNames).toContain('occurrence_evidence');
    expect(safetyTableNames).toContain('occurrence_actions');
    expect(safetyTableNames).toContain('emergencies');
    expect(safetyTableNames).toContain('emergency_passenger_snapshot');
    expect(safetyTableNames).toContain('emergency_actions');
    expect(safetyTableNames).toContain('contingency_plans');

    const billingTablesRes = await testPool.query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables WHERE table_schema = 'billing'`,
    );
    const billingTableNames = billingTablesRes.rows.map((r) => r.table_name);
    expect(billingTableNames).toContain('billing_cycles');
    expect(billingTableNames).toContain('pre_invoices');
    expect(billingTableNames).toContain('billing_items');
    expect(billingTableNames).toContain('billing_disputes');
    expect(billingTableNames).toContain('invoices');
    expect(billingTableNames).toContain('invoice_items');
    expect(billingTableNames).toContain('financial_adjustments');
    expect(billingTableNames).toContain('charges');
    expect(billingTableNames).toContain('payments');
    expect(billingTableNames).toContain('payment_allocations');
    expect(billingTableNames).toContain('reconciliations');
    expect(billingTableNames).toContain('provider_webhook_receipts');

    const fiscalTablesRes = await testPool.query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables WHERE table_schema = 'fiscal'`,
    );
    const fiscalTableNames = fiscalTablesRes.rows.map((r) => r.table_name);
    expect(fiscalTableNames).toContain('fiscal_documents');

    const reportingTablesRes = await testPool.query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables WHERE table_schema = 'reporting'`,
    );
    const reportingTableNames = reportingTablesRes.rows.map((r) => r.table_name);
    expect(reportingTableNames).toContain('daily_operational_kpis');
    expect(reportingTableNames).toContain('financial_kpi_snapshots');
    expect(reportingTableNames).toContain('export_jobs');
  });

  it('is idempotent and applies nothing on re-execution', async () => {
    const runner = new MigrationRunner(testPool, {
      log: () => undefined,
      warn: () => undefined,
      error: () => undefined,
    });

    const result = await runner.run(realMigrationsDir);
    expect(result.appliedCount).toBe(0);
    expect(result.appliedMigrations).toHaveLength(0);
  });

  it('fails and halts when an applied migration has a modified checksum', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tampered-migration-'));
    try {
      // Cria 0001 com conteúdo adulterado
      fs.writeFileSync(
        path.join(tmpDir, '0001_foundation.sql'),
        '-- TAMPERED CONTENT\nSELECT 1;',
      );

      const runner = new MigrationRunner(testPool, {
        log: () => undefined,
        warn: () => undefined,
        error: () => undefined,
      });

      await expect(runner.run(tmpDir)).rejects.toThrow(
        /Migration checksum mismatch for 0001_foundation.sql/,
      );
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('rolls back failed pending migrations and does not record them in schema_migrations', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'broken-migration-'));
    try {
      // Copia 0001 válida intacta
      const origContent = fs.readFileSync(
        path.join(realMigrationsDir, '0001_foundation.sql'),
        'utf8',
      );
      fs.writeFileSync(path.join(tmpDir, '0001_foundation.sql'), origContent);

      // Adiciona 0002 com erro sintático
      fs.writeFileSync(
        path.join(tmpDir, '0002_failing.sql'),
        'CREATE TABLE broken_table (syntax error here!!!);',
      );

      const runner = new MigrationRunner(testPool, {
        log: () => undefined,
        warn: () => undefined,
        error: () => undefined,
      });

      await expect(runner.run(tmpDir)).rejects.toThrow();

      const res = await testPool.query<{ name: string }>(
        'SELECT name FROM platform.schema_migrations',
      );
      const recorded = res.rows.map((r) => r.name);
      expect(recorded).not.toContain('0002_failing.sql');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('adopts existing database with tables but without schema_migrations tracking', async () => {
    const adoptionDb = `test_adopt_${Date.now()}`;
    await adminPool.query(`CREATE DATABASE ${adoptionDb}`);
    const adoptionPool = new Pool({
      connectionString: getDbUrlForDatabase(adoptionDb),
    });

    const adoptionDir = fs.mkdtempSync(path.join(os.tmpdir(), 'adoption-test-'));

    try {
      // Simula banco migrado manualmente antes do runner existir (apenas 0001)
      const origSql = fs.readFileSync(
        path.join(realMigrationsDir, '0001_foundation.sql'),
        'utf8',
      );
      await adoptionPool.query(origSql);
      fs.writeFileSync(path.join(adoptionDir, '0001_foundation.sql'), origSql);

      // Executa o runner
      const runner = new MigrationRunner(adoptionPool, {
        log: () => undefined,
        warn: () => undefined,
        error: () => undefined,
      });

      const result = await runner.run(adoptionDir);
      expect(result.adoptedMigrations).toContain('0001_foundation.sql');
      expect(result.appliedCount).toBe(0);

      // Verifica que foi registrado na tabela de controle
      const record = await adoptionPool.query<{ name: string }>(
        'SELECT name FROM platform.schema_migrations WHERE name = $1',
        ['0001_foundation.sql'],
      );
      expect(record.rows).toHaveLength(1);
    } finally {
      fs.rmSync(adoptionDir, { recursive: true, force: true });
      await adoptionPool.end();
      await adminPool.query(`
        SELECT pg_terminate_backend(pid)
        FROM pg_stat_activity
        WHERE datname = '${adoptionDb}' AND pid <> pg_backend_pid();
      `);
      await adminPool.query(`DROP DATABASE IF EXISTS ${adoptionDb}`);
    }
  });
});

