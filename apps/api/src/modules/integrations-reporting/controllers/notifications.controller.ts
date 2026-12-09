import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Post,
  Query,
} from '@nestjs/common';
import { z } from 'zod';
import { NotificationDispatcherService } from '../application/notification-dispatcher.service';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const createNotificationSchema = z.object({
  eventType: z.string().trim().min(2).max(120),
  templateKey: z.enum([
    'EMERGENCY_SOS_TRIGGERED',
    'BOARDING_CONFIRMED',
    'BOARDING_NO_SHOW',
    'TRIP_DISPATCHED',
    'INVOICE_ISSUED',
    'DRIVER_DOCUMENT_EXPIRING',
    'VEHICLE_DOCUMENT_EXPIRING',
    'CONTINGENCY_RESCUE_ASSIGNED',
    'GENERIC_OPERATIONAL_ALERT',
  ]),
  priority: z.enum(['LOW', 'NORMAL', 'HIGH', 'CRITICAL']).default('NORMAL'),
  recipientIds: z.array(z.string().trim().min(1)).max(100).optional(),
  channels: z.array(z.enum(['PUSH', 'EMAIL', 'WHATSAPP', 'SMS', 'IN_APP'])).max(5).optional(),
  payload: z.record(z.string(), z.unknown()).optional(),
});

@Controller('notifications')
export class NotificationsController {
  constructor(private readonly notificationService: NotificationDispatcherService) {}

  private extractTenantId(tenantIdHeader?: string): string {
    if (!tenantIdHeader || !UUID_REGEX.test(tenantIdHeader)) {
      throw new BadRequestException('Valid x-tenant-id header is required');
    }
    return tenantIdHeader;
  }

  @Post('intents')
  @HttpCode(HttpStatus.CREATED)
  async createAndDispatch(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-actor-id') actorIdHeader: string | undefined,
    @Body() body: unknown,
  ) {
    const tenantId = this.extractTenantId(tenantIdHeader);
    const parsed = createNotificationSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException({
        message: 'Invalid notification intent payload',
        errors: parsed.error.flatten(),
      });
    }
    return this.notificationService.enqueueAndDispatchIntent(
      tenantId,
      parsed.data,
      actorIdHeader ?? 'system',
    );
  }

  @Get('intents')
  async listIntents(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Query('limit') limitRaw?: string,
  ) {
    const tenantId = this.extractTenantId(tenantIdHeader);
    const limit = limitRaw ? Number.parseInt(limitRaw, 10) : 50;
    const safeLimit = Number.isFinite(limit) ? limit : 50;
    return this.notificationService.listRecentIntents(tenantId, safeLimit);
  }
}
