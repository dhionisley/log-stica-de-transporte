import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../common/database/database.module';
import { OutboxModule } from '../outbox/outbox.module';
import { OPERATIONS_CENTER_REPOSITORY_TOKEN } from './domain/operations-center.repository';
import { PostgresOperationsCenterRepository } from './infrastructure/postgres-operations-center.repository';
import { OperationsCenterService } from './application/operations-center.service';
import { RealtimeGatewayService } from './application/realtime-gateway.service';
import { RealtimeEventBusService } from './application/realtime-event-bus.service';
import { OperationsCenterController } from './controllers/operations-center.controller';
import { RealtimeStreamController } from './controllers/realtime-stream.controller';

@Module({
  imports: [DatabaseModule, OutboxModule],
  controllers: [OperationsCenterController, RealtimeStreamController],
  providers: [
    OperationsCenterService,
    RealtimeGatewayService,
    RealtimeEventBusService,
    {
      provide: OPERATIONS_CENTER_REPOSITORY_TOKEN,
      useClass: PostgresOperationsCenterRepository,
    },
  ],
  exports: [
    OperationsCenterService,
    RealtimeGatewayService,
    RealtimeEventBusService,
    OPERATIONS_CENTER_REPOSITORY_TOKEN,
  ],
})
export class OperationsCenterModule {}
