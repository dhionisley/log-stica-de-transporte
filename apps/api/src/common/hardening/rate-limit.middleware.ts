import { Injectable, type NestMiddleware } from '@nestjs/common';
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  SlidingWindowRateLimiter,
  type TrafficClass,
} from './sliding-window-rate-limiter';
import { PilotTelemetryService } from './pilot-telemetry.service';

export function classifyRouteTraffic(urlPath: string): TrafficClass {
  const path = urlPath.toLowerCase();
  if (path.includes('/safety/sos') || path.includes('/safety/emergencies')) {
    return 'SOS_CRITICAL';
  }
  if (path.includes('/reporting/')) {
    return 'REPORTING_EXPORT';
  }
  if (path.includes('/public/v1/')) {
    return 'PUBLIC_API';
  }
  return 'OPERATIONAL';
}

/**
 * Middleware global de rate limiting com isolamento de prioridade para `SOS_CRITICAL`.
 * Quando excedido, devolve HTTP 429 + `Retry-After` e registra no `PilotTelemetryService`.
 */
@Injectable()
export class RateLimitMiddleware implements NestMiddleware {
  private readonly limiter: SlidingWindowRateLimiter;

  constructor(private readonly telemetry: PilotTelemetryService) {
    this.limiter = new SlidingWindowRateLimiter();
  }

  use(req: IncomingMessage, res: ServerResponse, next: () => void): void {
    const url = req.url ?? '/';
    if (url.includes('/health/')) {
      next();
      return;
    }

    const trafficClass = classifyRouteTraffic(url);
    const tenantHeader = req.headers['x-tenant-id'];
    const tenantKey = Array.isArray(tenantHeader) ? tenantHeader[0] : (tenantHeader ?? 'anon');
    const ip = req.socket?.remoteAddress ?? 'local';
    const subjectKey = `${tenantKey}:${ip}`;

    const decision = this.limiter.consume(trafficClass, subjectKey);
    if (!decision.allowed) {
      this.telemetry.recordRateLimitTriggered();
      const retryAfterSeconds = Math.max(1, Math.ceil(decision.retryAfterMs / 1000));
      res.statusCode = 429;
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Retry-After', String(retryAfterSeconds));
      res.end(
        JSON.stringify({
          code: 'RATE_LIMIT_EXCEEDED',
          trafficClass: decision.trafficClass,
          retryAfterSeconds,
          message: 'Too many requests for this traffic class',
        }),
      );
      return;
    }

    next();
  }
}
