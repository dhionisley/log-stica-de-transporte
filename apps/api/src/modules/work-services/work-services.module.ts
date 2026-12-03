import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../common/database/database.module';
import { OutboxModule } from '../outbox/outbox.module';
import { ClientsModule } from '../clients/clients.module';
import { WorkforceModule } from '../workforce/workforce.module';
import { LocationModule } from '../locations/location.module';
import { WORK_SERVICE_REPOSITORY_TOKEN } from './domain/work-service.repository';
import { SERVICE_GEOFENCE_REPOSITORY_TOKEN } from './domain/service-geofence.repository';
import { PostgresWorkServiceRepository } from './infrastructure/postgres-work-service.repository';
import { PostgresServiceGeofenceRepository } from './infrastructure/postgres-service-geofence.repository';
import { WorkServiceManagementService } from './application/work-service-management.service';
import { ServiceGeofenceExecutionService } from './application/service-geofence-execution.service';
import { WorkServiceController } from './controllers/work-service.controller';
import { ServiceGeofenceController } from './controllers/service-geofence.controller';

@Module({
  imports: [DatabaseModule, OutboxModule, ClientsModule, WorkforceModule, LocationModule],
  controllers: [WorkServiceController, ServiceGeofenceController],
  providers: [
    WorkServiceManagementService,
    ServiceGeofenceExecutionService,
    {
      provide: WORK_SERVICE_REPOSITORY_TOKEN,
      useClass: PostgresWorkServiceRepository,
    },
    {
      provide: SERVICE_GEOFENCE_REPOSITORY_TOKEN,
      useClass: PostgresServiceGeofenceRepository,
    },
  ],
  exports: [
    WorkServiceManagementService,
    ServiceGeofenceExecutionService,
    WORK_SERVICE_REPOSITORY_TOKEN,
    SERVICE_GEOFENCE_REPOSITORY_TOKEN,
  ],
})
export class WorkServicesModule {}
