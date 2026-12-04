import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../common/database/database.module';
import { OutboxModule } from '../outbox/outbox.module';
import { FLEET_OPERATIONS_REPOSITORY_TOKEN } from './domain/fleet-operations.repository';
import { FLEET_LIFECYCLE_REPOSITORY_TOKEN } from './domain/fleet-lifecycle.repository';
import { PostgresFleetOperationsRepository } from './infrastructure/postgres-fleet-operations.repository';
import { PostgresFleetLifecycleRepository } from './infrastructure/postgres-fleet-lifecycle.repository';
import { FleetOperationsService } from './application/fleet-operations.service';
import { FleetLifecycleService } from './application/fleet-lifecycle.service';
import { FleetOperationsController } from './controllers/fleet-operations.controller';
import { FleetLifecycleController } from './controllers/fleet-lifecycle.controller';

@Module({
  imports: [DatabaseModule, OutboxModule],
  controllers: [FleetOperationsController, FleetLifecycleController],
  providers: [
    FleetOperationsService,
    FleetLifecycleService,
    {
      provide: FLEET_OPERATIONS_REPOSITORY_TOKEN,
      useClass: PostgresFleetOperationsRepository,
    },
    {
      provide: FLEET_LIFECYCLE_REPOSITORY_TOKEN,
      useClass: PostgresFleetLifecycleRepository,
    },
  ],
  exports: [
    FleetOperationsService,
    FleetLifecycleService,
    FLEET_OPERATIONS_REPOSITORY_TOKEN,
    FLEET_LIFECYCLE_REPOSITORY_TOKEN,
  ],
})
export class FleetOperationsModule {}
