import { Injectable, type NestMiddleware } from '@nestjs/common';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { PilotTelemetryService } from './pilot-telemetry.service';

/**
 * Middleware leve que alimenta automaticamente o `PilotTelemetryService` (`/health/sli`)
 * com a duração real e status HTTP de cada requisição sem capturar `tenant_id` ou PII.
 */
@Injectable()
export class SliMetricsMiddleware implements NestMiddleware {
  constructor(private readonly telemetry: PilotTelemetryService) {}

  use(_req: IncomingMessage, res: ServerResponse, next: () => void): void {
    const startNs = process.hrtime.bigint();
    res.on('finish', () => {
      const durationMs = Number(process.hrtime.bigint() - startNs) / 1_000_000;
      this.telemetry.recordHttpRequest(durationMs, res.statusCode ?? 200);
    });
    next();
  }
}
