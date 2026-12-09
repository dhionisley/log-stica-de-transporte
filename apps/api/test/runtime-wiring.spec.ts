import { EventEmitter } from 'node:events';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { firstValueFrom, take, toArray } from 'rxjs';
import { parseCorsOrigins } from '../src/config/environment';
import { PilotTelemetryService } from '../src/common/hardening/pilot-telemetry.service';
import { SliMetricsMiddleware } from '../src/common/hardening/sli-metrics.middleware';
import { RealtimeEventBusService } from '../src/modules/operations-center/application/realtime-event-bus.service';
import { buildRealtimeEnvelope } from '../src/modules/operations-center/domain/realtime-channel';

describe('API Runtime Wiring — CORS, SLI Middleware & Scoped Realtime Event Bus', () => {
  it('parses CORS origins cleanly from CSV environment string or wildcard', () => {
    expect(parseCorsOrigins('*')).toBe(true);
    expect(parseCorsOrigins('http://localhost:3001, https://app.example.com ')).toEqual([
      'http://localhost:3001',
      'https://app.example.com',
    ]);
  });

  it('records HTTP latency and status codes in PilotTelemetryService via SliMetricsMiddleware', () => {
    const telemetry = new PilotTelemetryService();
    const middleware = new SliMetricsMiddleware(telemetry);

    const res = new EventEmitter() as unknown as ServerResponse & EventEmitter;
    res.statusCode = 200;
    let nextCalled = false;
    middleware.use({} as IncomingMessage, res, () => {
      nextCalled = true;
    });
    expect(nextCalled).toBe(true);
    res.emit('finish');

    const snap = telemetry.getSliSnapshot();
    expect(snap.technical.totalRequests).toBe(1);
    expect(snap.technical.errorRequests).toBe(0);
  });

  it('isolates RealtimeEventBusService messages strictly by scopedTopic', async () => {
    const bus = new RealtimeEventBusService();
    const topicA = 'tenant:tenant-a:operations.overview';
    const topicB = 'tenant:tenant-b:operations.overview';

    const collectedPromise = firstValueFrom(
      bus.subscribeToScopedTopic(topicA).pipe(take(2), toArray()),
    );

    bus.publish(
      topicB,
      buildRealtimeEnvelope({
        type: 'TripDispatched',
        resourceType: 'Trip',
        resourceId: 't-b',
        resourceVersion: 1,
        data: { tripId: 't-b' },
      }),
    );

    bus.publish(
      topicA,
      buildRealtimeEnvelope({
        type: 'EmergencyTriggered',
        resourceType: 'Emergency',
        resourceId: 'em-a',
        resourceVersion: 1,
        data: { emergencyId: 'em-a' },
      }),
    );

    const events = await collectedPromise;
    expect(events).toHaveLength(2);
    expect(events[0].type).toBe('connected');
    expect(events[1].type).toBe('EmergencyTriggered');
    expect(events[1].id).toBeDefined();
  });
});
