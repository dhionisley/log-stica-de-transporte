export type TrafficClass =
  | 'SOS_CRITICAL'
  | 'OPERATIONAL'
  | 'PUBLIC_API'
  | 'REPORTING_EXPORT';

export interface RateLimitPolicy {
  windowMs: number;
  maxRequests: number;
}

export const DEFAULT_TRAFFIC_POLICIES: Record<TrafficClass, RateLimitPolicy> = {
  SOS_CRITICAL: { windowMs: 60_000, maxRequests: 1000 },
  OPERATIONAL: { windowMs: 60_000, maxRequests: 300 },
  PUBLIC_API: { windowMs: 60_000, maxRequests: 120 },
  REPORTING_EXPORT: { windowMs: 60_000, maxRequests: 20 },
};

export interface RateLimitDecision {
  allowed: boolean;
  trafficClass: TrafficClass;
  remaining: number;
  retryAfterMs: number;
}

/**
 * Sliding-window rate limiter particionado estritamente por `TrafficClass` + `subjectKey`.
 * Garante o Princípio 4 de `observability-dr.md`: saturação de workloads analíticos ou API pública
 * NUNCA compartilha cota nem bloqueia acionamentos `SOS_CRITICAL`.
 */
export class SlidingWindowRateLimiter {
  private readonly buckets = new Map<string, number[]>();
  private readonly policies: Record<TrafficClass, RateLimitPolicy>;

  constructor(customPolicies?: Partial<Record<TrafficClass, RateLimitPolicy>>) {
    this.policies = {
      ...DEFAULT_TRAFFIC_POLICIES,
      ...customPolicies,
    };
  }

  consume(
    trafficClass: TrafficClass,
    subjectKey: string,
    nowMs: number = Date.now(),
  ): RateLimitDecision {
    const policy = this.policies[trafficClass];
    const bucketKey = `${trafficClass}::${subjectKey}`;
    const cutoff = nowMs - policy.windowMs;

    const timestamps = (this.buckets.get(bucketKey) ?? []).filter((t) => t > cutoff);

    if (timestamps.length >= policy.maxRequests) {
      const oldest = timestamps[0];
      const retryAfterMs = Math.max(1, oldest + policy.windowMs - nowMs);
      this.buckets.set(bucketKey, timestamps);
      return {
        allowed: false,
        trafficClass,
        remaining: 0,
        retryAfterMs,
      };
    }

    timestamps.push(nowMs);
    this.buckets.set(bucketKey, timestamps);

    return {
      allowed: true,
      trafficClass,
      remaining: Math.max(0, policy.maxRequests - timestamps.length),
      retryAfterMs: 0,
    };
  }

  reset(): void {
    this.buckets.clear();
  }
}
