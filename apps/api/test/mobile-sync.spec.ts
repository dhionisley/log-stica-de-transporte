import { evaluateDeviceClock } from '../src/modules/mobile-sync/domain/clock-anomaly';
import { encodeSyncCursor, parseSyncCursor } from '../src/modules/mobile-sync/domain/sync-cursor';

describe('Mobile Offline Sync Domain Rules', () => {
  it('encodes and parses valid sync cursors and detects expired or corrupted cursors', () => {
    const now = new Date('2026-12-03T12:00:00.000Z');
    const recent = new Date('2026-12-03T11:30:00.000Z');
    const cursor = encodeSyncCursor(recent);

    const parsed = parseSyncCursor(cursor, now);
    expect(parsed.valid).toBe(true);
    expect(parsed.expired).toBe(false);
    expect(parsed.since?.toISOString()).toBe(recent.toISOString());

    const staleCursor = encodeSyncCursor(new Date('2026-11-01T00:00:00.000Z'));
    const parsedStale = parseSyncCursor(staleCursor, now);
    expect(parsedStale.valid).toBe(true);
    expect(parsedStale.expired).toBe(true);

    const invalid = parseSyncCursor('not-a-valid-cursor', now);
    expect(invalid.valid).toBe(false);
  });

  it('classifies normal events, late offline events (>60s) and clock anomalies (>15m)', () => {
    const serverNow = new Date('2026-12-03T12:00:00.000Z');

    const normal = evaluateDeviceClock(new Date('2026-12-03T11:59:40.000Z'), serverNow);
    expect(normal.isLateEvent).toBe(false);
    expect(normal.clockAnomaly).toBe(false);

    const late = evaluateDeviceClock(new Date('2026-12-03T11:55:00.000Z'), serverNow);
    expect(late.isLateEvent).toBe(true);
    expect(late.clockAnomaly).toBe(false);

    const anomalyPast = evaluateDeviceClock(new Date('2026-12-03T11:30:00.000Z'), serverNow);
    expect(anomalyPast.isLateEvent).toBe(true);
    expect(anomalyPast.clockAnomaly).toBe(true);

    const anomalyFuture = evaluateDeviceClock(new Date('2026-12-03T12:25:00.000Z'), serverNow);
    expect(anomalyFuture.isLateEvent).toBe(false);
    expect(anomalyFuture.clockAnomaly).toBe(true);
  });
});
