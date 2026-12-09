import { Controller, Get, Module, Optional } from '@nestjs/common';
import { CacheModule } from '../common/cache/cache.module';
import { DatabaseModule } from '../common/database/database.module';
import {
  PilotTelemetryService,
  type PilotSliSnapshot,
} from '../common/hardening/pilot-telemetry.service';
import { HealthService, ReadinessResult } from './health.service';
import { buildPlatformOpenApiSpec } from './openapi-spec.builder';

@Controller('health')
export class HealthController {
  constructor(
    private readonly healthService: HealthService,
    @Optional() private readonly telemetry?: PilotTelemetryService,
  ) {}

  @Get('live')
  live() {
    return { status: 'ok' };
  }

  @Get('ready')
  ready(): Promise<ReadinessResult> {
    return this.healthService.readiness();
  }

  @Get('sli')
  sli(): PilotSliSnapshot {
    return (this.telemetry ?? new PilotTelemetryService()).getSliSnapshot();
  }

  @Get('contracts')
  contracts() {
    return {
      apiVersion: 'v1',
      globalPrefix: '/internal/api/v1',
      requiredHeaders: ['x-tenant-id', 'authorization', 'x-request-id'],
      optionalHeaders: ['x-actor-id', 'x-client-company-id', 'x-api-key', 'x-provider-signature'],
      realtimeStream: '/internal/api/v1/operations/realtime/stream',
      openApiSpec: '/internal/api/v1/health/openapi.json',
      domains: [
        'platform',
        'iam',
        'clients',
        'workforce',
        'fleet',
        'fleet-operations',
        'locations',
        'work-services',
        'transport-requests',
        'trips',
        'planning',
        'optimization',
        'boarding',
        'mobile-sync',
        'tracking',
        'operations-center',
        'safety',
        'contracts',
        'billing',
        'fiscal',
        'reporting',
        'public-v1',
        'notifications',
        'assets',
        'runtime-workers',
      ],
    };
  }

  @Get('openapi.json')
  openApi() {
    return buildPlatformOpenApiSpec('/internal/api/v1');
  }
}

@Module({
  imports: [DatabaseModule, CacheModule],
  controllers: [HealthController],
  providers: [HealthService, PilotTelemetryService],
  exports: [PilotTelemetryService],
})
export class HealthModule {}
