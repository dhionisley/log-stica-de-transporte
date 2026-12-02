import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../common/database/database.module';
import { OutboxModule } from '../outbox/outbox.module';
import { ClientsModule } from '../clients/clients.module';
import { WorkforceModule } from '../workforce/workforce.module';
import { FleetModule } from '../fleet/fleet.module';
import { TRIP_REPOSITORY_TOKEN } from './domain/trip.repository';
import { PostgresTripRepository } from './infrastructure/postgres-trip.repository';
import { TripManagementService } from './application/trip-management.service';
import { TripController } from './controllers/trip.controller';

@Module({
  imports: [DatabaseModule, OutboxModule, ClientsModule, WorkforceModule, FleetModule],
  controllers: [TripController],
  providers: [
    TripManagementService,
    {
      provide: TRIP_REPOSITORY_TOKEN,
      useClass: PostgresTripRepository,
    },
  ],
  exports: [TripManagementService, TRIP_REPOSITORY_TOKEN],
})
export class TripsModule {}
