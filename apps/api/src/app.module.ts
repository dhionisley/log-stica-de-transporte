import { Module, type MiddlewareConsumer, type NestModule } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { validateEnvironment } from './config/environment';
import { ObservabilityModule } from './common/observability/observability.module';
import { StorageModule } from './common/storage/storage.module';
import { SliMetricsMiddleware } from './common/hardening/sli-metrics.middleware';
import { RateLimitMiddleware } from './common/hardening/rate-limit.middleware';
import { HealthModule } from './health/health.module';
import { PlatformModule } from './modules/platform/platform.module';
import { IamModule } from './modules/iam/iam.module';
import { ClientsModule } from './modules/clients/clients.module';
import { WorkforceModule } from './modules/workforce/workforce.module';
import { FleetModule } from './modules/fleet/fleet.module';
import { LocationModule } from './modules/locations/location.module';
import { WorkServicesModule } from './modules/work-services/work-services.module';
import { TransportRequestsModule } from './modules/transport-requests/transport-requests.module';
import { TripsModule } from './modules/trips/trips.module';
import { PlanningModule } from './modules/planning/planning.module';
import { BoardingModule } from './modules/boarding/boarding.module';
import { MobileSyncModule } from './modules/mobile-sync/mobile-sync.module';
import { TrackingModule } from './modules/tracking/tracking.module';
import { OperationsCenterModule } from './modules/operations-center/operations-center.module';
import { FleetOperationsModule } from './modules/fleet-operations/fleet-operations.module';
import { SafetyModule } from './modules/safety/safety.module';
import { BillingModule } from './modules/billing/billing.module';
import { IntegrationsReportingModule } from './modules/integrations-reporting/integrations-reporting.module';
import { RuntimeWorkersModule } from './modules/runtime-workers/runtime-workers.module';
import { AuditModule } from './modules/audit/audit.module';
import { OutboxModule } from './modules/outbox/outbox.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate: validateEnvironment }),
    ObservabilityModule,
    StorageModule,
    HealthModule,
    PlatformModule,
    IamModule,
    ClientsModule,
    WorkforceModule,
    FleetModule,
    LocationModule,
    WorkServicesModule,
    TransportRequestsModule,
    TripsModule,
    PlanningModule,
    BoardingModule,
    MobileSyncModule,
    TrackingModule,
    OperationsCenterModule,
    FleetOperationsModule,
    SafetyModule,
    BillingModule,
    IntegrationsReportingModule,
    RuntimeWorkersModule,
    AuditModule,
    OutboxModule,
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(SliMetricsMiddleware, RateLimitMiddleware).forRoutes('*');
  }
}
