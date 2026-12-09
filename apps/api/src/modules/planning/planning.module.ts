import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../common/database/database.module';
import { OutboxModule } from '../outbox/outbox.module';
import { TripsModule } from '../trips/trips.module';
import { WorkforceModule } from '../workforce/workforce.module';
import { FleetModule } from '../fleet/fleet.module';
import { PLANNING_REPOSITORY_TOKEN } from './domain/planning.repository';
import { OPTIMIZER_PORT_TOKEN } from './domain/optimizer.port';
import { OPTIMIZATION_GOVERNANCE_REPOSITORY_TOKEN } from './domain/optimization-governance.repository';
import { ROUTING_PROVIDER_PORT_TOKEN } from './domain/routing-provider.port';
import { OPTIMIZATION_ENGINE_PORT_TOKEN } from './domain/optimization-engine.port';
import { DeterministicOptimizerAdapter } from './domain/deterministic-optimizer.adapter';
import { OrHeuristicOptimizationSolver } from './domain/or-heuristic-optimization.solver';
import { PostgresPlanningRepository } from './infrastructure/postgres-planning.repository';
import { PostgresOptimizationGovernanceRepository } from './infrastructure/postgres-optimization-governance.repository';
import { HaversineRoutingProviderAdapter } from './infrastructure/haversine-routing-provider.adapter';
import { OsrmRoutingProviderAdapter } from './infrastructure/osrm-routing-provider.adapter';
import { PlanningManagementService } from './application/planning-management.service';
import { OptimizationGovernanceService } from './application/optimization-governance.service';
import { OptimizationEngineService } from './application/optimization-engine.service';
import { PlanningController } from './controllers/planning.controller';
import { OptimizationPolicyController } from './controllers/optimization-policy.controller';
import { OptimizationRunController } from './controllers/optimization-run.controller';

@Module({
  imports: [DatabaseModule, OutboxModule, TripsModule, WorkforceModule, FleetModule],
  controllers: [PlanningController, OptimizationPolicyController, OptimizationRunController],
  providers: [
    PlanningManagementService,
    OptimizationGovernanceService,
    OptimizationEngineService,
    {
      provide: PLANNING_REPOSITORY_TOKEN,
      useClass: PostgresPlanningRepository,
    },
    {
      provide: OPTIMIZER_PORT_TOKEN,
      useClass: DeterministicOptimizerAdapter,
    },
    {
      provide: OPTIMIZATION_GOVERNANCE_REPOSITORY_TOKEN,
      useClass: PostgresOptimizationGovernanceRepository,
    },
    {
      provide: ROUTING_PROVIDER_PORT_TOKEN,
      useFactory: () =>
        process.env.ROUTING_PROVIDER_MODE === 'osrm'
          ? new OsrmRoutingProviderAdapter()
          : new HaversineRoutingProviderAdapter(),
    },
    {
      provide: OPTIMIZATION_ENGINE_PORT_TOKEN,
      useFactory: () => new OrHeuristicOptimizationSolver(),
    },
  ],
  exports: [
    PlanningManagementService,
    OptimizationGovernanceService,
    OptimizationEngineService,
    PLANNING_REPOSITORY_TOKEN,
    OPTIMIZER_PORT_TOKEN,
    OPTIMIZATION_GOVERNANCE_REPOSITORY_TOKEN,
    ROUTING_PROVIDER_PORT_TOKEN,
    OPTIMIZATION_ENGINE_PORT_TOKEN,
  ],
})
export class PlanningModule {}
