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
import {
  ExportScopeDeniedError,
  ReportingService,
} from '../src/modules/integrations-reporting/application/reporting.service';
import {
  ApiKeyUnauthorizedError,
  PublicIntegrationsService,
} from '../src/modules/integrations-reporting/application/public-integrations.service';
import type {
  IWebhookDispatcherPort,
  WebhookDispatchRequest,
  WebhookDispatchResult,
} from '../src/modules/integrations-reporting/domain/webhook-dispatcher.port';
import { verifyOutboundWebhookSignature } from '../src/modules/integrations-reporting/domain/integrations-reporting.utils';

const baseConnectionString =
  process.env.TEST_DATABASE_URL ??
  'postgresql://transport:transport@127.0.0.1:5432/transport';

function getDbUrlForDatabase(dbName: string): string {
  const url = new URL(baseConnectionString);
  url.pathname = `/${dbName}`;
  return url.toString();
}

class FlakyOnceWebhookDispatcher implements IWebhookDispatcherPort {
  calls: WebhookDispatchRequest[] = [];

  async dispatch(request: WebhookDispatchRequest): Promise<WebhookDispatchResult> {
    this.calls.push(request);
    if (this.calls.length === 1) {
      return { success: false, httpStatus: 503, errorMessage: 'Upstream temporarily unavailable' };
    }
    return { success: true, httpStatus: 200 };
  }
}

describe('Analytics Projections, Scoped Exports, Public API v1 & Signed Webhooks PostgreSQL Integration (M13)', () => {
  const adminPool = new Pool({ connectionString: baseConnectionString });
  adminPool.on('error', () => undefined);
  const realMigrationsDir = path.resolve(__dirname, '../../../infrastructure/migrations');

  const testDbName = `test_m13_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
  let testPool: Pool;
  let appPool: Pool;

  let reportingService: ReportingService;
  let integrationsService: PublicIntegrationsService;
  let flakyDispatcher: FlakyOnceWebhookDispatcher;

  let tenantAId: string;
  let tenantBId: string;
  let company1Id: string;
  let company2Id: string;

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
    const tripService = new TripManagementService(
      appPool,
      tripRepo,
      clientRepo,
      workforceRepo,
      vehicleRepo,
      outboxRepo,
    );

    reportingService = new ReportingService(appPool, outboxRepo);
    flakyDispatcher = new FlakyOnceWebhookDispatcher();
    integrationsService = new PublicIntegrationsService(appPool, flakyDispatcher);

    tenantAId = (
      await tenantService.provisionTenant({
        legalName: 'M13 Tenant A',
        slug: `m13-a-${Date.now()}`,
      })
    ).id;
    tenantBId = (
      await tenantService.provisionTenant({
        legalName: 'M13 Tenant B',
        slug: `m13-b-${Date.now()}`,
      })
    ).id;

    company1Id = (
      await clientService.create(tenantAId, {
        legalName: 'Cliente Analítico 1',
        commercialName: 'C1',
        taxId: '33.000.167/0001-01',
      })
    ).id;
    company2Id = (
      await clientService.create(tenantAId, {
        legalName: 'Cliente Analítico 2',
        commercialName: 'C2',
        taxId: '11.222.333/0001-81',
      })
    ).id;

    const pDrv = await workforceService.createPerson(tenantAId, {
      fullName: 'Motorista M13',
      documentRef: '529.982.247-25',
    });
    const drv = await workforceService.createDriver(tenantAId, {
      personId: pDrv.id,
      licenseNumber: 'CNH-M13-01',
      licenseCategory: 'D',
      licenseExpiresAt: new Date('2028-12-31T00:00:00.000Z'),
    });
    const pPax = await workforceService.createPerson(tenantAId, {
      fullName: 'Passageiro M13',
      documentRef: '111.444.777-35',
    });
    const emp = await workforceService.createEmployee(tenantAId, { personId: pPax.id });
    const van = await vehicleService.create(tenantAId, {
      fleetCode: 'VAN-M13',
      plate: 'REP1A23',
      category: 'VAN',
      capacity: 15,
    });

    const t1 = await tripService.planTrip(tenantAId, {
      clientCompanyId: company1Id,
      plannedStartAt: new Date('2026-12-08T07:00:00.000Z'),
      plannedEndAt: new Date('2026-12-08T08:00:00.000Z'),
      driverId: drv.id,
      vehicleId: van.id,
      stops: [
        { sequenceNo: 1, stopType: 'PICKUP', locationSnapshot: { name: 'A' }, point: { latitude: -23.55, longitude: -46.63 } },
        { sequenceNo: 2, stopType: 'DROPOFF', locationSnapshot: { name: 'B' }, point: { latitude: -23.6, longitude: -46.68 } },
      ],
      passengers: [{ employeeId: emp.id, pickupSequenceNo: 1, dropoffSequenceNo: 2 }],
    });
    await tripService.confirmTrip(tenantAId, t1.id);
    await tripService.dispatchTrip(tenantAId, t1.id);
    await tripService.completeTrip(tenantAId, t1.id);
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

  it('refreshes materialized KPI projections, enforces scoped multi-company exports, and exports RLS-isolated tenant portability bundle', async () => {
    const refreshed = await reportingService.refreshProjections(tenantAId, '2026-12-08');
    expect(refreshed.operational.tripsCompleted).toBe(1);
    expect(refreshed.operational.activeVehicles).toBe(1);

    const kpisA = await reportingService.getKpiProjections(tenantAId);
    expect(kpisA.operational).toHaveLength(1);
    expect(kpisA.operational[0].tripsCompleted).toBe(1);

    // Tenant B não enxerga KPIs de Tenant A (RLS real)
    const kpisB = await reportingService.getKpiProjections(tenantBId);
    expect(kpisB.operational).toHaveLength(0);

    // Exportação CSV escopada para company1 vê 1 viagem; company2 não pode exportar dados da company1
    const csvC1 = await reportingService.createScopedExport(
      tenantAId,
      { exportType: 'OPERATIONAL_TRIPS', format: 'CSV', scopeClientCompanyId: company1Id },
      'system',
      company1Id,
    );
    expect(csvC1.rowCount).toBe(1);
    expect(csvC1.contentSha256).toHaveLength(64);

    await expect(
      reportingService.createScopedExport(
        tenantAId,
        { exportType: 'OPERATIONAL_TRIPS', format: 'CSV', scopeClientCompanyId: company1Id },
        'system',
        company2Id,
      ),
    ).rejects.toThrow(ExportScopeDeniedError);

    // Portabilidade do tenant A inclui apenas seus dados; tenant B tem 0 registros
    const portA = await reportingService.exportTenantPortabilityBundle(tenantAId);
    expect(portA.rowCount).toBeGreaterThanOrEqual(4); // 2 clients + 1 vehicle + 1 trip
    const portB = await reportingService.exportTenantPortabilityBundle(tenantBId);
    expect(portB.rowCount).toBe(0);
  });

  it('authenticates/revokes Public API v1 keys and dispatches signed outbound webhooks with retry and idempotency', async () => {
    const apiKey = await integrationsService.createApiKey(tenantAId, {
      name: 'ERP Sync Key',
      scopes: ['kpis:read'],
    });

    const authOk = await integrationsService.authenticateApiKey(
      tenantAId,
      apiKey.plainKey,
      'kpis:read',
    );
    expect(authOk.apiKeyId).toBe(apiKey.id);

    // Escopo não concedido é rejeitado
    await expect(
      integrationsService.authenticateApiKey(tenantAId, apiKey.plainKey, 'billing:write'),
    ).rejects.toThrow(ApiKeyUnauthorizedError);

    // Tenant B não autentica chave de Tenant A (RLS real)
    await expect(
      integrationsService.authenticateApiKey(tenantBId, apiKey.plainKey, 'kpis:read'),
    ).rejects.toThrow(ApiKeyUnauthorizedError);

    // Revogação invalida imediatamente
    await integrationsService.revokeApiKey(tenantAId, apiKey.id);
    await expect(
      integrationsService.authenticateApiKey(tenantAId, apiKey.plainKey, 'kpis:read'),
    ).rejects.toThrow(ApiKeyUnauthorizedError);

    // Webhooks assinados com retry após HTTP 503 + idempotência pós-entrega
    const webhookSigningKey = 'test-hmac-signing-key-integration-m13';
    const sub = await integrationsService.createWebhookSubscription(tenantAId, {
      endpoint: 'https://erp.example.com/webhooks/transport',
      secretReference: webhookSigningKey,
      eventFilters: ['InvoiceIssued'],
      maxAttempts: 3,
    });
    expect(sub.status).toBe('ACTIVE');

    const eventId = randomUUID();
    const attempt1 = await integrationsService.dispatchSignedEvent(tenantAId, {
      eventId,
      eventType: 'InvoiceIssued',
      payload: { invoiceId: 'inv-1', total: '1000.0000' },
    });
    expect(attempt1).toHaveLength(1);
    expect(attempt1[0].status).toBe('RETRY_SCHEDULED');
    expect(attempt1[0].attemptCount).toBe(1);
    expect(attempt1[0].nextAttemptAt).toBeDefined();

    // 2ª tentativa (retry) entrega com sucesso e assinatura HMAC válida!
    const attempt2 = await integrationsService.dispatchSignedEvent(tenantAId, {
      eventId,
      eventType: 'InvoiceIssued',
      payload: { invoiceId: 'inv-1', total: '1000.0000' },
    });
    expect(attempt2[0].status).toBe('DELIVERED');
    expect(attempt2[0].attemptCount).toBe(2);
    const lastSent = flakyDispatcher.calls[flakyDispatcher.calls.length - 1];
    expect(
      verifyOutboundWebhookSignature(webhookSigningKey, lastSent.signatureHeader, lastSent.rawPayload),
    ).toBe(true);

    // 3ª chamada para o mesmo (subscription_id, event_id) é idempotente (não reenvia!)
    const replay = await integrationsService.dispatchSignedEvent(tenantAId, {
      eventId,
      eventType: 'InvoiceIssued',
      payload: { invoiceId: 'inv-1', total: '1000.0000' },
    });
    expect(replay[0].idempotentReplay).toBe(true);
    expect(flakyDispatcher.calls).toHaveLength(2);
  });
});
