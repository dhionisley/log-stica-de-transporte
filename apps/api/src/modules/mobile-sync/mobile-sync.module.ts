import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../common/database/database.module';
import { BoardingModule } from '../boarding/boarding.module';
import { MOBILE_SYNC_REPOSITORY_TOKEN } from './domain/mobile-sync.repository';
import { PostgresMobileSyncRepository } from './infrastructure/postgres-mobile-sync.repository';
import { MobileSyncService } from './application/mobile-sync.service';
import { MobileSyncController } from './controllers/mobile-sync.controller';

@Module({
  imports: [DatabaseModule, BoardingModule],
  controllers: [MobileSyncController],
  providers: [
    MobileSyncService,
    {
      provide: MOBILE_SYNC_REPOSITORY_TOKEN,
      useClass: PostgresMobileSyncRepository,
    },
  ],
  exports: [MobileSyncService, MOBILE_SYNC_REPOSITORY_TOKEN],
})
export class MobileSyncModule {}
