import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../common/database/database.module';
import { OutboxModule } from '../outbox/outbox.module';
import { CONTRACT_REPOSITORY_TOKEN } from './domain/contract.repository';
import { BILLING_REPOSITORY_TOKEN } from './domain/billing.repository';
import { PostgresContractRepository } from './infrastructure/postgres-contract.repository';
import { PostgresBillingRepository } from './infrastructure/postgres-billing.repository';
import { ContractManagementService } from './application/contract-management.service';
import { BillingCycleService } from './application/billing-cycle.service';
import { ContractController } from './controllers/contract.controller';
import { BillingController } from './controllers/billing.controller';

@Module({
  imports: [DatabaseModule, OutboxModule],
  controllers: [ContractController, BillingController],
  providers: [
    ContractManagementService,
    BillingCycleService,
    {
      provide: CONTRACT_REPOSITORY_TOKEN,
      useClass: PostgresContractRepository,
    },
    {
      provide: BILLING_REPOSITORY_TOKEN,
      useClass: PostgresBillingRepository,
    },
  ],
  exports: [
    ContractManagementService,
    BillingCycleService,
    CONTRACT_REPOSITORY_TOKEN,
    BILLING_REPOSITORY_TOKEN,
  ],
})
export class BillingModule {}
