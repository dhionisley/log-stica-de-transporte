import * as path from 'node:path';
import { ForbiddenException } from '@nestjs/common';
import { Pool } from 'pg';
import { firstValueFrom, take, toArray } from 'rxjs';
import { createRlsAppPool } from './helpers/rls-test-pool';
import { MigrationRunner } from '../src/tooling/migration-runner';
import { seedPilotEnvironment } from '../src/tooling/seed-pilot';
import { PostgresOutboxRepository } from '../src/modules/outbox/infrastructure/postgres-outbox.repository';
import { PostgresOperationsCenterRepository } from '../src/modules/operations-center/infrastructure/postgres-operations-center.repository';
import { RealtimeGatewayService } from '../src/modules/operations-center/application/realtime-gateway.service';
import { RealtimeEventBusService } from '../src/modules/operations-center/application/realtime-event-bus.service';
import { RealtimeStreamController } from '../src/modules/operations-center/controllers/realtime-stream.controller';
import { InMemoryWebhookDispatcherAdapter } from '../src/modules/integrations-reporting/infrastructure/in-memory-webhook-dispatcher.adapter';
import { PublicIntegrationsService } from '../src/modules/integrations-reporting/application/public-integrations.service';
import { ReportingService } from '../src/modules/integrations-reporting/application/reporting.service';
import { PostgresFleetLifecycleRepository } from '../src/modules/fleet-operations/infrastructure/postgres-fleet-lifecycle.repository';
import { FleetLifecycleService } from '../src/modules/fleet-operations/application/fleet-lifecycle.service';
import { OperationsCenterService } from '../src/modules/operations-center/application/operations-center.service';
import { OutboxPublisherWorker } from '../src/modules/runtime-workers/outbox-publisher.worker';
import { ScheduledOperationsWorker } from '../src/modules/runtime-workers/scheduled-operations.worker';

const baseConnectionString =
  process.env.TEST_DATABASE_URL ??
  'postgresql://transport:transport@127.0.0.1:5432/transport';

function getDbUrlForDatabase(dbName: string): string {
  const url = new URL(baseConnectionString);
  url.pathname = `/${dbName}`;
  return url.toString();
}

describe('Runtime Wiring — Pilot Seed, OutboxPublisherWorker & Authorized SSE Stream Integration', () => {
  const adminPool = new Pool({ connectionString: baseConnectionString });
  adminPool.on('error', () => undefined);
  const realMigrationsDir = path.resolve(__dirname, '../../../infrastructure/migrations');

  const testDbName = `test_runtime_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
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

  it('seeds pilot environment idempotently, drains Outbox into Realtime SSE & signed webhooks, and enforces SSE channel authorization', async () => {
    // 1. Seed piloto idempotente
    const seed1 = await seedPilotEnvironment(appPool);
    expect(seed1.alreadySeeded).toBe(false);
    expect(seed1.plannedTripId).toBeDefined();
    expect(seed1.completedTripId).toBeDefined();

    const seed2 = await seedPilotEnvironment(appPool);
    expect(seed2.alreadySeeded).toBe(true);
    expect(seed2.tenantId).toBe(seed1.tenantId);

    // 2. Autorização SSE: PASSENGER é bloqueado em `operations.overview` (HTTP 403), OPERATOR é autorizado
    const eventBus = new RealtimeEventBusService();
    const gatewayService = new RealtimeGatewayService(
      appPool,
      new PostgresOperationsCenterRepository(appPool),
    );
    const streamController = new RealtimeStreamController(gatewayService, eventBus);

    await expect(
      streamController.stream(seed1.tenantId, {
        channel: 'operations.overview',
        actorRole: 'PASSENGER',
        actorSubjectId: 'pax-1',
      }),
    ).rejects.toThrow(ForbiddenException);

    const stream$ = await streamController.stream(seed1.tenantId, {
      channel: 'operations.overview',
      actorRole: 'OPERATOR',
      actorSubjectId: 'ops-1',
    });

    const receivedPromise = firstValueFrom(stream$.pipe(take(2), toArray()));

    // 3. Cadastra webhook assinado e drena o Outbox via OutboxPublisherWorker
    const dispatcher = new InMemoryWebhookDispatcherAdapter();
    const integrationsService = new PublicIntegrationsService(appPool, dispatcher);
    await integrationsService.createWebhookSubscription(seed1.tenantId, {
      endpoint: 'https://hooks.pilot.example.com/events',
      secretReference: 'pilot-outbox-hmac-signing-key',
      eventFilters: ['*'],
    });

    const worker = new OutboxPublisherWorker(
      appPool,
      new PostgresOutboxRepository(),
      eventBus,
      integrationsService,
    );

    const batch1 = await worker.processPendingForTenant(seed1.tenantId, 50);
    expect(batch1.claimedCount).toBeGreaterThan(0);
    expect(batch1.publishedCount).toBe(batch1.claimedCount);
    expect(batch1.realtimeBroadcastCount).toBeGreaterThanOrEqual(batch1.publishedCount);
    expect(batch1.webhookDeliveriesAttempted).toBe(batch1.publishedCount);
    expect(dispatcher.sentRequests.length).toBe(batch1.publishedCount);

    // O stream SSE recebeu o evento `connected` + pelo menos 1 evento real drenado do Outbox!
    const received = await receivedPromise;
    expect(received).toHaveLength(2);
    expect(received[0].type).toBe('connected');
    expect(received[1].type).toBeDefined();

    // Segunda passagem do worker não reprocessa eventos já publicados
    const batch2 = await worker.processPendingForTenant(seed1.tenantId, 50);
    expect(batch2.claimedCount).toBe(0);

    // 4. Valida ScheduledOperationsWorker (compliance sweep, reporting refresh e tracking retention)
    const opsRepo = new PostgresOperationsCenterRepository(appPool);
    const outboxRepo = new PostgresOutboxRepository();
    const scheduledWorker = new ScheduledOperationsWorker(
      appPool,
      worker,
      new FleetLifecycleService(appPool, new PostgresFleetLifecycleRepository(appPool), outboxRepo),
      new ReportingService(appPool, outboxRepo),
      new OperationsCenterService(appPool, opsRepo, outboxRepo),
    );

    const complianceSweep = await scheduledWorker.runFleetComplianceSweep([seed1.tenantId]);
    expect(complianceSweep.tenantsProcessed).toBe(1);

    const reportingSweep = await scheduledWorker.runReportingRefreshSweep([seed1.tenantId]);
    expect(reportingSweep.tenantsProcessed).toBe(1);
    expect(reportingSweep.results[0].details.tripsCompleted).toBe(1);

    const retentionSweep = await scheduledWorker.runTrackingRetentionSweep([seed1.tenantId], 90);
    expect(retentionSweep.tenantsProcessed).toBe(1);
    expect(retentionSweep.results[0].details.retentionDays).toBe(90);
  });
});
