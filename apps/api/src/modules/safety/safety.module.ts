import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../common/database/database.module';
import { OutboxModule } from '../outbox/outbox.module';
import { SAFETY_REPOSITORY_TOKEN } from './domain/safety.repository';
import { CONTINGENCY_REPOSITORY_TOKEN } from './domain/contingency.repository';
import { PostgresSafetyRepository } from './infrastructure/postgres-safety.repository';
import { PostgresContingencyRepository } from './infrastructure/postgres-contingency.repository';
import { SafetyManagementService } from './application/safety-management.service';
import { ContingencyService } from './application/contingency.service';
import { SafetyController } from './controllers/safety.controller';
import { ContingencyController } from './controllers/contingency.controller';

@Module({
  imports: [DatabaseModule, OutboxModule],
  controllers: [SafetyController, ContingencyController],
  providers: [
    SafetyManagementService,
    ContingencyService,
    {
      provide: SAFETY_REPOSITORY_TOKEN,
      useClass: PostgresSafetyRepository,
    },
    {
      provide: CONTINGENCY_REPOSITORY_TOKEN,
      useClass: PostgresContingencyRepository,
    },
  ],
  exports: [
    SafetyManagementService,
    ContingencyService,
    SAFETY_REPOSITORY_TOKEN,
    CONTINGENCY_REPOSITORY_TOKEN,
  ],
})
export class SafetyModule {}
