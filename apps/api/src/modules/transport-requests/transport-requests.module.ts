import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../common/database/database.module';
import { OutboxModule } from '../outbox/outbox.module';
import { ClientsModule } from '../clients/clients.module';
import { WorkforceModule } from '../workforce/workforce.module';
import { LocationModule } from '../locations/location.module';
import { TRANSPORT_REQUEST_REPOSITORY_TOKEN } from './domain/transport-request.repository';
import { PostgresTransportRequestRepository } from './infrastructure/postgres-transport-request.repository';
import { TransportRequestManagementService } from './application/transport-request-management.service';
import { TransportRequestController } from './controllers/transport-request.controller';

@Module({
  imports: [DatabaseModule, OutboxModule, ClientsModule, WorkforceModule, LocationModule],
  controllers: [TransportRequestController],
  providers: [
    TransportRequestManagementService,
    {
      provide: TRANSPORT_REQUEST_REPOSITORY_TOKEN,
      useClass: PostgresTransportRequestRepository,
    },
  ],
  exports: [TransportRequestManagementService, TRANSPORT_REQUEST_REPOSITORY_TOKEN],
})
export class TransportRequestsModule {}
