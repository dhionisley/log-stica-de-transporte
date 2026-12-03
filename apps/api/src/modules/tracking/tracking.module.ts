import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../common/database/database.module';
import { OutboxModule } from '../outbox/outbox.module';
import { TRACKING_REPOSITORY_TOKEN } from './domain/tracking.repository';
import { PostgresTrackingRepository } from './infrastructure/postgres-tracking.repository';
import { TrackingManagementService } from './application/tracking-management.service';
import { TrackingController } from './controllers/tracking.controller';

@Module({
  imports: [DatabaseModule, OutboxModule],
  controllers: [TrackingController],
  providers: [
    TrackingManagementService,
    {
      provide: TRACKING_REPOSITORY_TOKEN,
      useClass: PostgresTrackingRepository,
    },
  ],
  exports: [TrackingManagementService, TRACKING_REPOSITORY_TOKEN],
})
export class TrackingModule {}
