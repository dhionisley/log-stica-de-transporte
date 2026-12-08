import { Injectable } from '@nestjs/common';

export interface LatencySummary {
  count: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  maxMs: number;
}

export interface PilotSliSnapshot {
  generatedAt: string;
  uptimeSeconds: number;
  technical: {
    totalRequests: number;
    errorRequests: number;
    errorRate: number;
    latency: LatencySummary;
  };
  operational: {
    sosTriggersTotal: number;
    sosDeduplicatedTotal: number;
    offlineCommandsProcessed: number;
  };
  security: {
    rateLimitTriggeredTotal: number;
    webhookSignatureFailuresTotal: number;
    crossTenantDenialsTotal: number;
  };
}

function computePercentile(sortedValues: number[], p: number): number {
  if (sortedValues.length === 0) return 0;
  const idx = Math.min(
    sortedValues.length - 1,
    Math.max(0, Math.ceil((p / 100) * sortedValues.length) - 1),
  );
  return Number(sortedValues[idx].toFixed(2));
}

/**
 * Coletor leve de SLIs técnicos, operacionais e de segurança (observability-dr.md Seções 6–11).
 * Nunca armazena `tenant_id` nem PII como labels de alta cardinalidade (Princípio 9).
 */
@Injectable()
export class PilotTelemetryService {
  private readonly startedAtMs = Date.now();
  private readonly maxLatencySamples = 1000;
  private latencySamples: number[] = [];

  private totalRequests = 0;
  private errorRequests = 0;
  private sosTriggersTotal = 0;
  private sosDeduplicatedTotal = 0;
  private offlineCommandsProcessed = 0;
  private rateLimitTriggeredTotal = 0;
  private webhookSignatureFailuresTotal = 0;
  private crossTenantDenialsTotal = 0;

  recordHttpRequest(durationMs: number, statusCode: number): void {
    this.totalRequests++;
    if (statusCode >= 500) {
      this.errorRequests++;
    }
    const cleanMs = Number.isFinite(durationMs) && durationMs >= 0 ? durationMs : 0;
    if (this.latencySamples.length >= this.maxLatencySamples) {
      this.latencySamples.shift();
    }
    this.latencySamples.push(cleanMs);
  }

  recordSosTrigger(deduplicated: boolean): void {
    if (deduplicated) {
      this.sosDeduplicatedTotal++;
    } else {
      this.sosTriggersTotal++;
    }
  }

  recordOfflineCommands(count: number): void {
    if (count > 0) this.offlineCommandsProcessed += count;
  }

  recordRateLimitTriggered(): void {
    this.rateLimitTriggeredTotal++;
  }

  recordWebhookSignatureFailure(): void {
    this.webhookSignatureFailuresTotal++;
  }

  recordCrossTenantDenial(): void {
    this.crossTenantDenialsTotal++;
  }

  getSliSnapshot(now: Date = new Date()): PilotSliSnapshot {
    const sorted = [...this.latencySamples].sort((a, b) => a - b);
    const errorRate =
      this.totalRequests > 0
        ? Number((this.errorRequests / this.totalRequests).toFixed(6))
        : 0;

    return {
      generatedAt: now.toISOString(),
      uptimeSeconds: Math.max(0, Math.floor((now.getTime() - this.startedAtMs) / 1000)),
      technical: {
        totalRequests: this.totalRequests,
        errorRequests: this.errorRequests,
        errorRate,
        latency: {
          count: sorted.length,
          p50Ms: computePercentile(sorted, 50),
          p95Ms: computePercentile(sorted, 95),
          p99Ms: computePercentile(sorted, 99),
          maxMs: sorted.length > 0 ? Number(sorted[sorted.length - 1].toFixed(2)) : 0,
        },
      },
      operational: {
        sosTriggersTotal: this.sosTriggersTotal,
        sosDeduplicatedTotal: this.sosDeduplicatedTotal,
        offlineCommandsProcessed: this.offlineCommandsProcessed,
      },
      security: {
        rateLimitTriggeredTotal: this.rateLimitTriggeredTotal,
        webhookSignatureFailuresTotal: this.webhookSignatureFailuresTotal,
        crossTenantDenialsTotal: this.crossTenantDenialsTotal,
      },
    };
  }
}
