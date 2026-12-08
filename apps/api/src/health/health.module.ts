import { Controller, Get, Module, Optional } from '@nestjs/common';
import { CacheModule } from '../common/cache/cache.module';
import { DatabaseModule } from '../common/database/database.module';
import {
  PilotTelemetryService,
  type PilotSliSnapshot,
} from '../common/hardening/pilot-telemetry.service';
import { HealthService, ReadinessResult } from './health.service';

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
}

@Module({
  imports: [DatabaseModule, CacheModule],
  controllers: [HealthController],
  providers: [HealthService, PilotTelemetryService],
  exports: [PilotTelemetryService],
})
export class HealthModule {}
