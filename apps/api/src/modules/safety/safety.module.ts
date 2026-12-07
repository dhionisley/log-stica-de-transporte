import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../common/database/database.module';
import { OutboxModule } from '../outbox/outbox.module';
import { SAFETY_REPOSITORY_TOKEN } from './domain/safety.repository';
import { PostgresSafetyRepository } from './infrastructure/postgres-safety.repository';
import { SafetyManagementService } from './application/safety-management.service';
import { SafetyController } from './controllers/safety.controller';

@Module({
  imports: [DatabaseModule, OutboxModule],
  controllers: [SafetyController],
  providers: [
    SafetyManagementService,
    {
      provide: SAFETY_REPOSITORY_TOKEN,
      useClass: PostgresSafetyRepository,
    },
  ],
  exports: [SafetyManagementService, SAFETY_REPOSITORY_TOKEN],
})
export class SafetyModule {}
