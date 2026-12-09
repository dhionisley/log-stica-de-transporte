import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../common/database/database.module';
import { OutboxModule } from '../outbox/outbox.module';
import { OperationsCenterModule } from '../operations-center/operations-center.module';
import { FleetOperationsModule } from '../fleet-operations/fleet-operations.module';
import { IntegrationsReportingModule } from '../integrations-reporting/integrations-reporting.module';
import { OutboxPublisherWorker } from './outbox-publisher.worker';
import { ScheduledOperationsWorker } from './scheduled-operations.worker';
import { RuntimeAdminController } from './runtime-admin.controller';

@Module({
  imports: [
    DatabaseModule,
    OutboxModule,
    OperationsCenterModule,
    FleetOperationsModule,
    IntegrationsReportingModule,
  ],
  controllers: [RuntimeAdminController],
  providers: [OutboxPublisherWorker, ScheduledOperationsWorker],
  exports: [OutboxPublisherWorker, ScheduledOperationsWorker],
})
export class RuntimeWorkersModule {}
