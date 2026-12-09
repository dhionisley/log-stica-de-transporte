import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../common/database/database.module';
import { OutboxModule } from '../outbox/outbox.module';
import { WEBHOOK_DISPATCHER_PORT_TOKEN } from './domain/webhook-dispatcher.port';
import { InMemoryWebhookDispatcherAdapter } from './infrastructure/in-memory-webhook-dispatcher.adapter';
import { HttpWebhookDispatcherAdapter } from './infrastructure/http-webhook-dispatcher.adapter';
import { ReportingService } from './application/reporting.service';
import { PublicIntegrationsService } from './application/public-integrations.service';
import {
  PublicApiV1Controller,
  ReportingController,
  WebhooksIntegrationsController,
} from './controllers/integrations-reporting.controller';

@Module({
  imports: [DatabaseModule, OutboxModule],
  controllers: [ReportingController, WebhooksIntegrationsController, PublicApiV1Controller],
  providers: [
    ReportingService,
    PublicIntegrationsService,
    {
      provide: WEBHOOK_DISPATCHER_PORT_TOKEN,
      useFactory: () =>
        process.env.WEBHOOK_DISPATCHER_MODE === 'http'
          ? new HttpWebhookDispatcherAdapter()
          : new InMemoryWebhookDispatcherAdapter(),
    },
  ],
  exports: [ReportingService, PublicIntegrationsService, WEBHOOK_DISPATCHER_PORT_TOKEN],
})
export class IntegrationsReportingModule {}
