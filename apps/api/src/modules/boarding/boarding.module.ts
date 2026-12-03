import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../common/database/database.module';
import { OutboxModule } from '../outbox/outbox.module';
import { BOARDING_REPOSITORY_TOKEN } from './domain/boarding.repository';
import { PostgresBoardingRepository } from './infrastructure/postgres-boarding.repository';
import { BoardingManagementService } from './application/boarding-management.service';
import { BoardingController } from './controllers/boarding.controller';

@Module({
  imports: [DatabaseModule, OutboxModule],
  controllers: [BoardingController],
  providers: [
    BoardingManagementService,
    {
      provide: BOARDING_REPOSITORY_TOKEN,
      useClass: PostgresBoardingRepository,
    },
  ],
  exports: [BoardingManagementService, BOARDING_REPOSITORY_TOKEN],
})
export class BoardingModule {}
