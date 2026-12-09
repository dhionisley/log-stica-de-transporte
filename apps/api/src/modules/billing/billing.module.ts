import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../common/database/database.module';
import { OutboxModule } from '../outbox/outbox.module';
import { CONTRACT_REPOSITORY_TOKEN } from './domain/contract.repository';
import { BILLING_REPOSITORY_TOKEN } from './domain/billing.repository';
import { FISCAL_PAYMENTS_REPOSITORY_TOKEN } from './domain/fiscal-payments.repository';
import { FISCAL_PROVIDER_PORT_TOKEN } from './domain/fiscal-provider.port';
import { PAYMENT_PROVIDER_PORT_TOKEN } from './domain/payment-provider.port';
import { PostgresContractRepository } from './infrastructure/postgres-contract.repository';
import { PostgresBillingRepository } from './infrastructure/postgres-billing.repository';
import { PostgresFiscalPaymentsRepository } from './infrastructure/postgres-fiscal-payments.repository';
import { SimulatedNfseFiscalAdapter } from './infrastructure/simulated-nfse-fiscal.adapter';
import { SimulatedPixBoletoPaymentAdapter } from './infrastructure/simulated-pix-boleto-payment.adapter';
import { ContractManagementService } from './application/contract-management.service';
import { BillingCycleService } from './application/billing-cycle.service';
import { FiscalAndPaymentsService } from './application/fiscal-and-payments.service';
import { ContractController } from './controllers/contract.controller';
import { BillingController } from './controllers/billing.controller';
import { FiscalPaymentsController } from './controllers/fiscal-payments.controller';

@Module({
  imports: [DatabaseModule, OutboxModule],
  controllers: [ContractController, BillingController, FiscalPaymentsController],
  providers: [
    ContractManagementService,
    BillingCycleService,
    FiscalAndPaymentsService,
    {
      provide: CONTRACT_REPOSITORY_TOKEN,
      useClass: PostgresContractRepository,
    },
    {
      provide: BILLING_REPOSITORY_TOKEN,
      useClass: PostgresBillingRepository,
    },
    {
      provide: FISCAL_PAYMENTS_REPOSITORY_TOKEN,
      useClass: PostgresFiscalPaymentsRepository,
    },
    {
      provide: FISCAL_PROVIDER_PORT_TOKEN,
      useFactory: () => new SimulatedNfseFiscalAdapter(),
    },
    {
      provide: PAYMENT_PROVIDER_PORT_TOKEN,
      useFactory: () =>
        new SimulatedPixBoletoPaymentAdapter(
          process.env.PAYMENT_WEBHOOK_SECRET ?? 'dev-payment-webhook-hmac-key-v1',
        ),
    },
  ],
  exports: [
    ContractManagementService,
    BillingCycleService,
    FiscalAndPaymentsService,
    CONTRACT_REPOSITORY_TOKEN,
    BILLING_REPOSITORY_TOKEN,
    FISCAL_PAYMENTS_REPOSITORY_TOKEN,
    FISCAL_PROVIDER_PORT_TOKEN,
    PAYMENT_PROVIDER_PORT_TOKEN,
  ],
})
export class BillingModule {}
