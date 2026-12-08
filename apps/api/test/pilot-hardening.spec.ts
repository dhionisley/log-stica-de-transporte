import { SlidingWindowRateLimiter } from '../src/common/hardening/sliding-window-rate-limiter';
import { PilotTelemetryService } from '../src/common/hardening/pilot-telemetry.service';
import { HealthController } from '../src/health/health.module';
import type { HealthService } from '../src/health/health.service';

describe('Pilot Hardening — Priority Rate Limiter & Low-Cardinality SLI Telemetry (M14)', () => {
  it('isolates SOS_CRITICAL traffic so REPORTING_EXPORT saturation never blocks emergency calls', () => {
    const limiter = new SlidingWindowRateLimiter({
      REPORTING_EXPORT: { windowMs: 60_000, maxRequests: 2 },
      SOS_CRITICAL: { windowMs: 60_000, maxRequests: 10 },
    });

    const now = 1_700_000_000_000;
    expect(limiter.consume('REPORTING_EXPORT', 'subject-1', now).allowed).toBe(true);
    expect(limiter.consume('REPORTING_EXPORT', 'subject-1', now + 10).allowed).toBe(true);
    const throttled = limiter.consume('REPORTING_EXPORT', 'subject-1', now + 20);
    expect(throttled.allowed).toBe(false);
    expect(throttled.retryAfterMs).toBeGreaterThan(0);

    // SOS_CRITICAL para o mesmo subject continua 100% permitido!
    const sosDecision = limiter.consume('SOS_CRITICAL', 'subject-1', now + 20);
    expect(sosDecision.allowed).toBe(true);

    // Após janela deslizar, REPORTING_EXPORT volta a ser permitido
    const afterWindow = limiter.consume('REPORTING_EXPORT', 'subject-1', now + 60_001);
    expect(afterWindow.allowed).toBe(true);
  });

  it('computes accurate latency percentiles and security/operational SLI counters via HealthController /health/sli', () => {
    const telemetry = new PilotTelemetryService();
    const durations = [10, 20, 30, 40, 50, 60, 70, 80, 90, 250];
    for (const d of durations) {
      telemetry.recordHttpRequest(d, d === 250 ? 500 : 200);
    }
    telemetry.recordSosTrigger(false);
    telemetry.recordSosTrigger(true);
    telemetry.recordRateLimitTriggered();
    telemetry.recordWebhookSignatureFailure();
    telemetry.recordCrossTenantDenial();

    const controller = new HealthController({} as HealthService, telemetry);
    const snap = controller.sli();

    expect(snap.technical.totalRequests).toBe(10);
    expect(snap.technical.errorRequests).toBe(1);
    expect(snap.technical.errorRate).toBe(0.1);
    expect(snap.technical.latency.p50Ms).toBe(50);
    expect(snap.technical.latency.p95Ms).toBe(250);
    expect(snap.technical.latency.maxMs).toBe(250);
    expect(snap.operational.sosTriggersTotal).toBe(1);
    expect(snap.operational.sosDeduplicatedTotal).toBe(1);
    expect(snap.security.rateLimitTriggeredTotal).toBe(1);
    expect(snap.security.webhookSignatureFailuresTotal).toBe(1);
    expect(snap.security.crossTenantDenialsTotal).toBe(1);
  });
});
