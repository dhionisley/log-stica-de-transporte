import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  Post,
  Query,
} from '@nestjs/common';
import { z } from 'zod';
import { MobileSyncService } from '../application/mobile-sync.service';
import { MobileSyncDomainError } from '../domain/mobile-sync.types';

const RegisterDeviceSchema = z.object({
  platform: z.enum(['ANDROID', 'IOS', 'WEB_PWA']),
  appVersion: z.string().min(1),
  devicePublicId: z.string().min(3),
});

const SyncCommandSchema = z.object({
  clientEventId: z.string().uuid(),
  commandType: z.enum([
    'ConfirmDriverBoarding',
    'ConfirmPassengerBoarding',
    'ConfirmDriverDropoff',
    'ConfirmPassengerDropoff',
    'StartPickupWait',
    'CloseNoShow',
    'CancelPassenger',
  ]),
  aggregateType: z.string().min(1),
  aggregateId: z.string().uuid(),
  knownVersion: z.number().int().positive().optional(),
  deviceRecordedAt: z.string().datetime(),
  payload: z.record(z.string(), z.unknown()).optional(),
});

const SyncBatchSchema = z.object({
  deviceId: z.string().uuid().optional(),
  lastServerCursor: z.string().optional(),
  commands: z.array(SyncCommandSchema).max(100),
});

@Controller()
export class MobileSyncController {
  constructor(private readonly syncService: MobileSyncService) {}

  private requireTenant(tenantId?: string): string {
    if (!tenantId) {
      throw new BadRequestException({ code: 'TENANT_HEADER_REQUIRED', message: 'Missing x-tenant-id header' });
    }
    return tenantId;
  }

  @Post('mobile/devices')
  async registerDevice(
    @Headers('x-tenant-id') tenantId: string,
    @Headers('x-actor-id') actorId: string | undefined,
    @Body() body: unknown,
  ) {
    const tid = this.requireTenant(tenantId);
    const parsed = RegisterDeviceSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException({ code: 'VALIDATION_ERROR', issues: parsed.error.issues });
    }
    return this.syncService.registerDevice(tid, { ...parsed.data, userId: actorId });
  }

  @Get('driver/me/active-operation')
  async getDriverActiveOperation(
    @Headers('x-tenant-id') tenantId: string,
    @Query('driverId') driverId: string,
  ) {
    const tid = this.requireTenant(tenantId);
    if (!driverId || !z.string().uuid().safeParse(driverId).success) {
      throw new BadRequestException({ code: 'INVALID_DRIVER_ID', message: 'Valid driverId UUID is required' });
    }
    return this.syncService.getDriverActiveOperation(tid, driverId);
  }

  @Get('passenger/me/current-operation')
  async getPassengerCurrentOperation(
    @Headers('x-tenant-id') tenantId: string,
    @Query('employeeId') employeeId: string,
  ) {
    const tid = this.requireTenant(tenantId);
    if (!employeeId || !z.string().uuid().safeParse(employeeId).success) {
      throw new BadRequestException({ code: 'INVALID_EMPLOYEE_ID', message: 'Valid employeeId UUID is required' });
    }
    return this.syncService.getPassengerCurrentOperation(tid, employeeId);
  }

  @Post('mobile/sync')
  async syncBatch(
    @Headers('x-tenant-id') tenantId: string,
    @Headers('x-actor-id') actorId: string | undefined,
    @Body() body: unknown,
  ) {
    const tid = this.requireTenant(tenantId);
    const parsed = SyncBatchSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException({ code: 'VALIDATION_ERROR', issues: parsed.error.issues });
    }

    try {
      return await this.syncService.syncBatch(tid, {
        deviceId: parsed.data.deviceId,
        actorId,
        lastServerCursor: parsed.data.lastServerCursor,
        commands: parsed.data.commands.map((c) => ({
          ...c,
          deviceRecordedAt: new Date(c.deviceRecordedAt),
        })),
      });
    } catch (err) {
      if (err instanceof MobileSyncDomainError) {
        throw new BadRequestException({ code: err.code, message: err.message });
      }
      throw err;
    }
  }
}
