import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../common/database/database.module';
import { OutboxModule } from '../outbox/outbox.module';
import { FLEET_OPERATIONS_REPOSITORY_TOKEN } from './domain/fleet-operations.repository';
import { PostgresFleetOperationsRepository } from './infrastructure/postgres-fleet-operations.repository';
import { FleetOperationsService } from './application/fleet-operations.service';
import { FleetOperationsController } from './controllers/fleet-operations.controller';

@Module({
  imports: [DatabaseModule, OutboxModule],
  controllers: [FleetOperationsController],
  providers: [
    FleetOperationsService,
    {
      provide: FLEET_OPERATIONS_REPOSITORY_TOKEN,
      useClass: PostgresFleetOperationsRepository,
    },
  ],
  exports: [FleetOperationsService, FLEET_OPERATIONS_REPOSITORY_TOKEN],
})
export class FleetOperationsModule {}
