import type { IncomingMessage, ServerResponse } from 'node:http';
import { HttpWebhookDispatcherAdapter } from '../src/modules/integrations-reporting/infrastructure/http-webhook-dispatcher.adapter';
import { OsrmRoutingProviderAdapter } from '../src/modules/planning/infrastructure/osrm-routing-provider.adapter';
import { SignedAssetStorageAdapter } from '../src/common/storage/signed-asset-storage.adapter';
import {
  classifyRouteTraffic,
  RateLimitMiddleware,
} from '../src/common/hardening/rate-limit.middleware';
import { PilotTelemetryService } from '../src/common/hardening/pilot-telemetry.service';

describe('Production Adapters & Priority Rate-Limit Middleware', () => {
  it('dispatches HTTP signed webhooks cleanly and reports 5xx or network failures without throwing', async () => {
    const capturedHeaders: Array<Record<string, string>> = [];
    const okAdapter = new HttpWebhookDispatcherAdapter({
      fetchImpl: async (_url, init) => {
        capturedHeaders.push((init?.headers ?? {}) as Record<string, string>);
        return { ok: true, status: 202, statusText: 'Accepted' };
      },
    });

    const okRes = await okAdapter.dispatch({
      endpoint: 'https://partner.example.com/hook',
      eventId: 'evt-100',
      eventType: 'InvoiceIssued',
      signatureHeader: 't=2026-12-09T12:00:00Z,v1=abc',
      rawPayload: '{"ok":true}',
    });
    expect(okRes.success).toBe(true);
    expect(okRes.httpStatus).toBe(202);
    expect(capturedHeaders[0]['x-transport-event-id']).toBe('evt-100');
    expect(capturedHeaders[0]['x-transport-signature']).toBe('t=2026-12-09T12:00:00Z,v1=abc');

    const failAdapter = new HttpWebhookDispatcherAdapter({
      fetchImpl: async () => {
        throw new Error('ECONNREFUSED');
      },
    });
    const failRes = await failAdapter.dispatch({
      endpoint: 'https://down.example.com/hook',
      eventId: 'evt-101',
      eventType: 'InvoiceIssued',
      signatureHeader: 't=2026-12-09T12:00:00Z,v1=abc',
      rawPayload: '{"ok":true}',
    });
    expect(failRes.success).toBe(false);
    expect(failRes.errorMessage).toContain('ECONNREFUSED');
  });

  it('uses OSRM road network matrix when available and falls back gracefully to Haversine when OSRM fails', async () => {
    const points = [
      { pointId: 'P1', latitude: -23.55052, longitude: -46.633308 },
      { pointId: 'P2', latitude: -23.561414, longitude: -46.655881 },
    ];

    const liveOsrm = new OsrmRoutingProviderAdapter({
      baseUrl: 'http://osrm.internal:5000',
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        json: async () => ({
          code: 'Ok',
          distances: [
            [0, 3200],
            [3300, 0],
          ],
          durations: [
            [0, 420],
            [450, 0],
          ],
        }),
      }),
    });

    const okMatrix = await liveOsrm.computeMatrix(points);
    expect(okMatrix.provider).toBe('OSRM_DRIVING');
    expect(okMatrix.trafficContext).toBe('OSRM_ROAD_NETWORK');
    expect(okMatrix.entries.find((e) => e.originId === 'P1' && e.destinationId === 'P2')?.distanceMeters).toBe(3200);

    const downOsrm = new OsrmRoutingProviderAdapter({
      baseUrl: 'http://osrm.internal:5000',
      fetchImpl: async () => {
        throw new Error('ETIMEDOUT');
      },
    });

    const fbMatrix = await downOsrm.computeMatrix(points);
    expect(fbMatrix.provider).toBe('OSRM_DRIVING_FALLBACK');
    expect(fbMatrix.trafficContext).toBe('OSRM_FALLBACK_GEODESIC');
    expect(fbMatrix.entries).toHaveLength(4);
  });

  it('signs tenant-scoped asset download URLs with HMAC-SHA256, rejects expired tokens and cross-tenant keys', async () => {
    const storage = new SignedAssetStorageAdapter({
      signingKey: 'unit-test-asset-hmac-key',
    });

    const stored = await storage.putObject({
      tenantId: 'tenant-a',
      classification: 'INSPECTION_EVIDENCE',
      fileName: 'pneu dianteiro.jpg',
      contentType: 'image/jpeg',
      content: Buffer.from('fake-jpeg-bytes'),
    });

    expect(stored.objectKey.startsWith('tenant-a/inspection_evidence/')).toBe(true);
    expect(stored.sha256).toHaveLength(64);

    const t0 = new Date('2026-12-09T12:00:00.000Z');
    const presigned = storage.createPresignedDownloadUrl({
      tenantId: 'tenant-a',
      objectKey: stored.objectKey,
      ttlSeconds: 120,
      now: t0,
    });

    expect(
      storage.verifyDownloadToken({
        tenantId: 'tenant-a',
        objectKey: stored.objectKey,
        token: presigned.token,
        now: new Date('2026-12-09T12:01:00.000Z'),
      }),
    ).toBe(true);

    // Cross-tenant rejeitado
    expect(
      storage.verifyDownloadToken({
        tenantId: 'tenant-b',
        objectKey: stored.objectKey,
        token: presigned.token,
        now: new Date('2026-12-09T12:01:00.000Z'),
      }),
    ).toBe(false);

    // Token expirado rejeitado
    expect(
      storage.verifyDownloadToken({
        tenantId: 'tenant-a',
        objectKey: stored.objectKey,
        token: presigned.token,
        now: new Date('2026-12-09T12:02:05.000Z'),
      }),
    ).toBe(false);
  });

  it('classifies route traffic accurately and returns HTTP 429 on reporting burst while preserving SOS priority', () => {
    expect(classifyRouteTraffic('/internal/api/v1/safety/sos')).toBe('SOS_CRITICAL');
    expect(classifyRouteTraffic('/internal/api/v1/reporting/exports')).toBe('REPORTING_EXPORT');
    expect(classifyRouteTraffic('/internal/api/v1/public/v1/kpis')).toBe('PUBLIC_API');
    expect(classifyRouteTraffic('/internal/api/v1/trips')).toBe('OPERATIONAL');

    const telemetry = new PilotTelemetryService();
    const middleware = new RateLimitMiddleware(telemetry);

    const makeReq = (url: string) =>
      ({
        url,
        headers: { 'x-tenant-id': 'tenant-rl' },
        socket: { remoteAddress: '127.0.0.1' },
      }) as unknown as IncomingMessage;

    const makeRes = () => {
      const headers: Record<string, string> = {};
      return {
        statusCode: 200,
        headers,
        body: '',
        setHeader(k: string, v: string) {
          headers[k] = v;
        },
        end(chunk: string) {
          this.body = chunk;
        },
      };
    };

    // Estoura cota de REPORTING_EXPORT (default 20 req/min)
    for (let i = 0; i < 20; i++) {
      let called = false;
      middleware.use(makeReq('/internal/api/v1/reporting/kpis'), makeRes() as unknown as ServerResponse, () => {
        called = true;
      });
      expect(called).toBe(true);
    }

    const blockedRes = makeRes();
    let blockedNext = false;
    middleware.use(
      makeReq('/internal/api/v1/reporting/kpis'),
      blockedRes as unknown as ServerResponse,
      () => {
        blockedNext = true;
      },
    );
    expect(blockedNext).toBe(false);
    expect(blockedRes.statusCode).toBe(429);
    expect(blockedRes.headers['Retry-After']).toBeDefined();
    expect(telemetry.getSliSnapshot().security.rateLimitTriggeredTotal).toBe(1);

    // SOS para o MESMO tenant/IP continua passando normalmente!
    let sosNext = false;
    middleware.use(
      makeReq('/internal/api/v1/safety/sos'),
      makeRes() as unknown as ServerResponse,
      () => {
        sosNext = true;
      },
    );
    expect(sosNext).toBe(true);
  });
});
