import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../common/database/database.module';
import { OutboxModule } from '../outbox/outbox.module';
import { OperationsCenterModule } from '../operations-center/operations-center.module';
import { IntegrationsReportingModule } from '../integrations-reporting/integrations-reporting.module';
import { OutboxPublisherWorker } from './outbox-publisher.worker';

@Module({
  imports: [DatabaseModule, OutboxModule, OperationsCenterModule, IntegrationsReportingModule],
  providers: [OutboxPublisherWorker],
  exports: [OutboxPublisherWorker],
})
export class RuntimeWorkersModule {}
