import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import {
  mapOutboxEventToNotificationIntent,
  renderNotificationTemplate,
} from '../src/modules/integrations-reporting/domain/notification-channel.port';
import { SimulatedNotificationChannelAdapter } from '../src/modules/integrations-reporting/infrastructure/simulated-notification-channel.adapter';
import { HttpNotificationChannelAdapter } from '../src/modules/integrations-reporting/infrastructure/http-notification-channel.adapter';
import { NotificationDispatcherService } from '../src/modules/integrations-reporting/application/notification-dispatcher.service';
import { SignedAssetStorageAdapter } from '../src/common/storage/signed-asset-storage.adapter';
import { AssetsController, type HttpDownloadResponse } from '../src/common/storage/assets.controller';
import { buildPlatformOpenApiSpec } from '../src/health/openapi-spec.builder';
import { HealthController } from '../src/health/health.module';
import type { HealthService } from '../src/health/health.service';

const TENANT_A = '11111111-1111-4111-8111-111111111111';
const TENANT_B = '22222222-2222-4222-8222-222222222222';
const ACTOR_A = '33333333-3333-4333-8333-333333333333';

function createMockPool(executedQueries: Array<{ text: string; params?: unknown[] }>): Pool {
  const client = {
    query: jest.fn(async (text: string, params?: unknown[]) => {
      executedQueries.push({ text, params });
      if (text.includes('FROM integration.notification_intents')) {
        return {
          rows: [
            {
              id: '44444444-4444-4444-8444-444444444444',
              tenant_id: TENANT_A,
              event_type: 'safety.emergency.triggered',
              priority: 'CRITICAL',
              template_key: 'EMERGENCY_SOS_TRIGGERED',
              payload: { emergencyId: 'sos-1' },
              created_at: new Date('2026-12-09T12:00:00Z'),
            },
          ],
        };
      }
      return { rows: [] };
    }),
    release: jest.fn(),
  } as unknown as PoolClient;

  return {
    connect: jest.fn(async () => client),
  } as unknown as Pool;
}

describe('Notification Dispatch Pipeline, Signed Assets Controller & OpenAPI 3.1', () => {
  describe('Notification templates & Outbox mapping', () => {
    it('renders CRITICAL SOS template with PUSH, WHATSAPP and IN_APP channels', () => {
      const rendered = renderNotificationTemplate('EMERGENCY_SOS_TRIGGERED', 'CRITICAL', {
        emergencyId: 'sos-900',
        severity: 'CRITICAL',
      });

      expect(rendered.priority).toBe('CRITICAL');
      expect(rendered.title).toContain('ALERTA SOS');
      expect(rendered.body).toContain('sos-900');
      expect(rendered.channels).toEqual(['PUSH', 'WHATSAPP', 'IN_APP']);
    });

    it('maps domain outbox events to structured notification intents and ignores silent events', () => {
      const sos = mapOutboxEventToNotificationIntent('safety.emergency.triggered', {
        driverId: 'drv-1',
      });
      expect(sos).toEqual({
        templateKey: 'EMERGENCY_SOS_TRIGGERED',
        priority: 'CRITICAL',
        recipientIds: ['drv-1'],
      });

      const invoice = mapOutboxEventToNotificationIntent('billing.invoice.issued', {
        invoiceNumber: 'INV-2026-001',
      });
      expect(invoice?.templateKey).toBe('INVOICE_ISSUED');
      expect(invoice?.priority).toBe('NORMAL');

      const silent = mapOutboxEventToNotificationIntent('tracking.position.ingested', {});
      expect(silent).toBeNull();
    });

    it('persists intent with RLS context, audits CRITICAL alerts, and falls back to IN_APP on primary failure', async () => {
      const queries: Array<{ text: string; params?: unknown[] }> = [];
      const pool = createMockPool(queries);
      const adapter = new SimulatedNotificationChannelAdapter();
      adapter.setChannelFailure('PUSH', true);

      const service = new NotificationDispatcherService(pool, adapter);
      const result = await service.enqueueAndDispatchIntent(
        TENANT_A,
        {
          eventType: 'safety.emergency.triggered',
          templateKey: 'EMERGENCY_SOS_TRIGGERED',
          priority: 'CRITICAL',
          channels: ['PUSH'],
          recipientIds: ['op-center-1'],
          payload: { emergencyId: 'sos-fallback-1' },
        },
        ACTOR_A,
      );

      expect(result.deliveries).toHaveLength(2);
      expect(result.deliveries[0]).toMatchObject({ channel: 'PUSH', delivered: false });
      expect(result.deliveries[1]).toMatchObject({ channel: 'IN_APP', delivered: true });
      expect(result.allDelivered).toBe(false);

      expect(queries.some((q) => q.text.includes("set_config('app.tenant_id'"))).toBe(true);
      expect(queries.some((q) => q.text.includes('INSERT INTO integration.notification_intents'))).toBe(
        true,
      );
      expect(queries.some((q) => q.text.includes('INSERT INTO audit.audit_records'))).toBe(true);

      const listed = await service.listRecentIntents(TENANT_A, 10);
      expect(listed).toHaveLength(1);
      expect(listed[0].templateKey).toBe('EMERGENCY_SOS_TRIGGERED');
    });

    it('sends signed HMAC HTTP requests via HttpNotificationChannelAdapter and fails gracefully when unconfigured', async () => {
      const unconfigured = new HttpNotificationChannelAdapter({ gatewayUrl: '' });
      const missingRes = await unconfigured.send({
        intentId: 'int-1',
        tenantId: TENANT_A,
        channel: 'PUSH',
        priority: 'HIGH',
        templateKey: 'TRIP_DISPATCHED',
        title: 'Viagem iniciada',
        body: 'Viagem TR-01 em deslocamento.',
        recipientIds: ['drv-1'],
        metadata: {},
      });
      expect(missingRes.delivered).toBe(false);
      expect(missingRes.errorMessage).toContain('NOTIFICATION_GATEWAY_URL');

      const fetchSpy = jest.spyOn(globalThis, 'fetch').mockResolvedValue({
        ok: true,
        status: 202,
        json: async () => ({ messageId: 'gw-msg-42' }),
      } as unknown as globalThis.Response);

      try {
        const httpAdapter = new HttpNotificationChannelAdapter({
          gatewayUrl: 'https://notify.example.internal',
          signingKey: 'unit-test-hmac-key-notif-01',
          timeoutMs: 3000,
        });
        const okRes = await httpAdapter.send({
          intentId: 'int-2',
          tenantId: TENANT_A,
          channel: 'WHATSAPP',
          priority: 'CRITICAL',
          templateKey: 'EMERGENCY_SOS_TRIGGERED',
          title: 'ALERTA SOS',
          body: 'SOS acionado',
          recipientIds: ['coord-1'],
          metadata: { emergencyId: 'e-1' },
        });

        expect(okRes.delivered).toBe(true);
        expect(okRes.providerMessageId).toBe('gw-msg-42');
        expect(fetchSpy).toHaveBeenCalledWith(
          'https://notify.example.internal/dispatch',
          expect.objectContaining({
            method: 'POST',
            headers: expect.objectContaining({
              'x-transport-tenant-id': TENANT_A,
              'x-transport-channel': 'WHATSAPP',
              'x-transport-signature': expect.stringMatching(/^t=.+,v1=[0-9a-f]{64}$/),
            }),
          }),
        );
      } finally {
        fetchSpy.mockRestore();
      }
    });
  });

  describe('Signed Assets Controller (Tenant-scoped Upload & HMAC Download)', () => {
    it('uploads allowed evidence, issues presigned URL, serves binary on valid token, and blocks cross-tenant access', async () => {
      const storage = new SignedAssetStorageAdapter({
        signingKey: 'unit-test-hmac-key-asset-01',
        baseDownloadUrl: 'https://api.example.internal/internal/api/v1/assets/download',
      });
      const controller = new AssetsController(storage);

      const sampleBytes = Buffer.from('PDF-EVIDENCE-SAMPLE-BYTES', 'utf8');
      const uploaded = await controller.uploadAsset(TENANT_A, {
        classification: 'INSPECTION_EVIDENCE',
        fileName: 'vistoria-01.pdf',
        contentType: 'application/pdf',
        contentBase64: sampleBytes.toString('base64'),
        ttlSeconds: 180,
      });

      expect(uploaded.descriptor.objectKey.startsWith(`${TENANT_A}/inspection_evidence/`)).toBe(true);
      expect(uploaded.presignedDownload.token).toContain('.');

      // Bloqueia cross-tenant ao tentar gerar nova URL assinada
      expect(() =>
        controller.presignDownload(TENANT_B, {
          objectKey: uploaded.descriptor.objectKey,
          ttlSeconds: 120,
        }),
      ).toThrow(ForbiddenException);

      // Bloqueia MIME type inseguro (ex.: text/html)
      await expect(
        controller.uploadAsset(TENANT_A, {
          classification: 'OCCURRENCE_EVIDENCE',
          fileName: 'xss.html',
          contentType: 'text/html',
          contentBase64: Buffer.from('<script>alert(1)</script>').toString('base64'),
        }),
      ).rejects.toThrow(BadRequestException);

      // Download com token válido devolve bytes exatos + headers seguros
      const headers: Record<string, string> = {};
      let statusCode = 0;
      let sentBody: Buffer | undefined;
      const mockRes = {
        setHeader: (k: string, v: string) => {
          headers[k] = v;
        },
        status: (code: number) => {
          statusCode = code;
          return mockRes;
        },
        send: (buf: Buffer) => {
          sentBody = buf;
          return mockRes;
        },
      } as unknown as HttpDownloadResponse;

      await controller.downloadSignedAsset(
        uploaded.descriptor.objectKey,
        uploaded.presignedDownload.token,
        TENANT_A,
        mockRes,
      );

      expect(statusCode).toBe(200);
      expect(sentBody?.equals(sampleBytes)).toBe(true);
      expect(headers['Content-Type']).toBe('application/pdf');
      expect(headers['X-Content-Type-Options']).toBe('nosniff');
      expect(headers['X-Asset-Sha256']).toBe(uploaded.descriptor.sha256);

      // Download com header de outro tenant ou token adulterado falha com 403
      await expect(
        controller.downloadSignedAsset(
          uploaded.descriptor.objectKey,
          uploaded.presignedDownload.token,
          TENANT_B,
          mockRes,
        ),
      ).rejects.toThrow(ForbiddenException);

      await expect(
        controller.downloadSignedAsset(
          uploaded.descriptor.objectKey,
          `${uploaded.presignedDownload.token}tampered`,
          TENANT_A,
          mockRes,
        ),
      ).rejects.toThrow(ForbiddenException);

      // Token válido mas objeto ausente no backend retorna 404
      const ghostKey = `${TENANT_A}/driver_document/ghost.pdf`;
      const ghostSigned = storage.createPresignedDownloadUrl({
        tenantId: TENANT_A,
        objectKey: ghostKey,
      });
      await expect(
        controller.downloadSignedAsset(ghostKey, ghostSigned.token, TENANT_A, mockRes),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('OpenAPI 3.1 Spec & Health Contracts', () => {
    it('builds valid OpenAPI 3.1.0 specification covering all core operational domains', () => {
      const spec = buildPlatformOpenApiSpec('/internal/api/v1') as {
        openapi: string;
        paths: Record<string, Record<string, unknown>>;
        components: { securitySchemes: Record<string, unknown> };
        tags: Array<{ name: string }>;
      };

      expect(spec.openapi).toBe('3.1.0');
      expect(spec.components.securitySchemes).toHaveProperty('BearerAuth');
      expect(spec.components.securitySchemes).toHaveProperty('PublicApiKey');
      expect(spec.paths['/emergencies/sos']).toHaveProperty('post');
      expect(spec.paths['/operations/realtime/stream']).toHaveProperty('get');
      expect(spec.paths['/notifications/intents']).toHaveProperty('post');
      expect(spec.paths['/assets/upload']).toHaveProperty('post');
      expect(spec.paths['/health/openapi.json']).toHaveProperty('get');

      const tagNames = spec.tags.map((t) => t.name);
      expect(tagNames).toEqual(
        expect.arrayContaining(['notifications', 'assets', 'safety', 'billing', 'public-v1']),
      );

      const healthController = new HealthController({} as HealthService);
      const contracts = healthController.contracts();
      expect(contracts.openApiSpec).toBe('/internal/api/v1/health/openapi.json');
      expect(contracts.domains).toEqual(expect.arrayContaining(['notifications', 'assets']));
      expect((healthController.openApi() as { openapi: string }).openapi).toBe('3.1.0');
    });
  });
});
