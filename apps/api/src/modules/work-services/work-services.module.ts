import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../common/database/database.module';
import { OutboxModule } from '../outbox/outbox.module';
import { ClientsModule } from '../clients/clients.module';
import { WorkforceModule } from '../workforce/workforce.module';
import { LocationModule } from '../locations/location.module';
import { WORK_SERVICE_REPOSITORY_TOKEN } from './domain/work-service.repository';
import { PostgresWorkServiceRepository } from './infrastructure/postgres-work-service.repository';
import { WorkServiceManagementService } from './application/work-service-management.service';
import { WorkServiceController } from './controllers/work-service.controller';

@Module({
  imports: [DatabaseModule, OutboxModule, ClientsModule, WorkforceModule, LocationModule],
  controllers: [WorkServiceController],
  providers: [
    WorkServiceManagementService,
    {
      provide: WORK_SERVICE_REPOSITORY_TOKEN,
      useClass: PostgresWorkServiceRepository,
    },
  ],
  exports: [WorkServiceManagementService, WORK_SERVICE_REPOSITORY_TOKEN],
})
export class WorkServicesModule {}
