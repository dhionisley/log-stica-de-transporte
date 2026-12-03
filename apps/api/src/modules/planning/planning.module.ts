import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../common/database/database.module';
import { OutboxModule } from '../outbox/outbox.module';
import { TripsModule } from '../trips/trips.module';
import { WorkforceModule } from '../workforce/workforce.module';
import { FleetModule } from '../fleet/fleet.module';
import { PLANNING_REPOSITORY_TOKEN } from './domain/planning.repository';
import { OPTIMIZER_PORT_TOKEN } from './domain/optimizer.port';
import { DeterministicOptimizerAdapter } from './domain/deterministic-optimizer.adapter';
import { PostgresPlanningRepository } from './infrastructure/postgres-planning.repository';
import { PlanningManagementService } from './application/planning-management.service';
import { PlanningController } from './controllers/planning.controller';

@Module({
  imports: [DatabaseModule, OutboxModule, TripsModule, WorkforceModule, FleetModule],
  controllers: [PlanningController],
  providers: [
    PlanningManagementService,
    {
      provide: PLANNING_REPOSITORY_TOKEN,
      useClass: PostgresPlanningRepository,
    },
    {
      provide: OPTIMIZER_PORT_TOKEN,
      useClass: DeterministicOptimizerAdapter,
    },
  ],
  exports: [PlanningManagementService, PLANNING_REPOSITORY_TOKEN, OPTIMIZER_PORT_TOKEN],
})
export class PlanningModule {}
