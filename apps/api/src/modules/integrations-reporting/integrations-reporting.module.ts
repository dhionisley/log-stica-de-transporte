import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../common/database/database.module';
import { OutboxModule } from '../outbox/outbox.module';
import { WEBHOOK_DISPATCHER_PORT_TOKEN } from './domain/webhook-dispatcher.port';
import { NOTIFICATION_CHANNEL_PORT_TOKEN } from './domain/notification-channel.port';
import { InMemoryWebhookDispatcherAdapter } from './infrastructure/in-memory-webhook-dispatcher.adapter';
import { HttpWebhookDispatcherAdapter } from './infrastructure/http-webhook-dispatcher.adapter';
import { SimulatedNotificationChannelAdapter } from './infrastructure/simulated-notification-channel.adapter';
import { HttpNotificationChannelAdapter } from './infrastructure/http-notification-channel.adapter';
import { ReportingService } from './application/reporting.service';
import { PublicIntegrationsService } from './application/public-integrations.service';
import { NotificationDispatcherService } from './application/notification-dispatcher.service';
import {
  PublicApiV1Controller,
  ReportingController,
  WebhooksIntegrationsController,
} from './controllers/integrations-reporting.controller';
import { NotificationsController } from './controllers/notifications.controller';

@Module({
  imports: [DatabaseModule, OutboxModule],
  controllers: [
    ReportingController,
    WebhooksIntegrationsController,
    PublicApiV1Controller,
    NotificationsController,
  ],
  providers: [
    ReportingService,
    PublicIntegrationsService,
    NotificationDispatcherService,
    {
      provide: WEBHOOK_DISPATCHER_PORT_TOKEN,
      useFactory: () =>
        process.env.WEBHOOK_DISPATCHER_MODE === 'http'
          ? new HttpWebhookDispatcherAdapter()
          : new InMemoryWebhookDispatcherAdapter(),
    },
    {
      provide: NOTIFICATION_CHANNEL_PORT_TOKEN,
      useFactory: () =>
        process.env.NOTIFICATION_DISPATCHER_MODE === 'http'
          ? new HttpNotificationChannelAdapter()
          : new SimulatedNotificationChannelAdapter(),
    },
  ],
  exports: [
    ReportingService,
    PublicIntegrationsService,
    NotificationDispatcherService,
    WEBHOOK_DISPATCHER_PORT_TOKEN,
    NOTIFICATION_CHANNEL_PORT_TOKEN,
  ],
})
export class IntegrationsReportingModule {}
