import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Headers,
  NotFoundException,
  Param,
  Post,
} from '@nestjs/common';
import { z } from 'zod';
import {
  BoardingManagementService,
  TripPassengerNotFoundError,
} from '../application/boarding-management.service';
import { BoardingDomainError } from '../domain/boarding.types';

const confirmSchema = z.object({
  recordedAtDevice: z.string().datetime().optional(),
});

const reasonSchema = z.object({
  reason: z.string().trim().min(1),
});

const cancelSchema = z.object({
  reason: z.string().trim().min(1),
  adminException: z.boolean().optional(),
});

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Controller('trip-passengers')
export class BoardingController {
  constructor(private readonly service: BoardingManagementService) {}

  private extractTenantId(tenantIdHeader?: string): string {
    if (!tenantIdHeader || !UUID_REGEX.test(tenantIdHeader)) {
      throw new BadRequestException('Valid x-tenant-id header is required');
    }
    return tenantIdHeader;
  }

  private handleError(err: unknown): never {
    if (err instanceof TripPassengerNotFoundError) {
      throw new NotFoundException(err.message);
    }
    if (err instanceof BoardingDomainError) {
      throw new ConflictException({ code: err.code, message: err.message });
    }
    throw err;
  }

  @Post(':passengerId/boarding/driver-confirm')
  async driverConfirmBoarding(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-actor-id') actorId: string | undefined,
    @Param('passengerId') passengerId: string,
    @Body() body: unknown,
  ) {
    const tenantId = this.extractTenantId(tenantIdHeader);
    const parsed = confirmSchema.safeParse(body ?? {});
    if (!parsed.success) throw new BadRequestException(parsed.error.message);

    try {
      return await this.service.confirmBoarding(
        tenantId,
        passengerId,
        'DRIVER',
        actorId ?? 'system',
        parsed.data.recordedAtDevice ? new Date(parsed.data.recordedAtDevice) : undefined,
      );
    } catch (err) {
      this.handleError(err);
    }
  }

  @Post(':passengerId/boarding/passenger-confirm')
  async passengerConfirmBoarding(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-actor-id') actorId: string | undefined,
    @Param('passengerId') passengerId: string,
    @Body() body: unknown,
  ) {
    const tenantId = this.extractTenantId(tenantIdHeader);
    const parsed = confirmSchema.safeParse(body ?? {});
    if (!parsed.success) throw new BadRequestException(parsed.error.message);

    try {
      return await this.service.confirmBoarding(
        tenantId,
        passengerId,
        'PASSENGER',
        actorId ?? 'system',
        parsed.data.recordedAtDevice ? new Date(parsed.data.recordedAtDevice) : undefined,
      );
    } catch (err) {
      this.handleError(err);
    }
  }

  @Post(':passengerId/boarding/admin-exception')
  async adminBoardingException(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-actor-id') actorId: string | undefined,
    @Param('passengerId') passengerId: string,
    @Body() body: unknown,
  ) {
    const tenantId = this.extractTenantId(tenantIdHeader);
    const parsed = reasonSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.message);

    try {
      return await this.service.applyBoardingAdminException(
        tenantId,
        passengerId,
        parsed.data.reason,
        actorId ?? 'system',
      );
    } catch (err) {
      this.handleError(err);
    }
  }

  @Post(':passengerId/boarding/contest')
  async contestBoarding(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-actor-id') actorId: string | undefined,
    @Param('passengerId') passengerId: string,
    @Body() body: unknown,
  ) {
    const tenantId = this.extractTenantId(tenantIdHeader);
    const parsed = reasonSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.message);

    try {
      return await this.service.contestBoarding(
        tenantId,
        passengerId,
        parsed.data.reason,
        actorId ?? 'system',
      );
    } catch (err) {
      this.handleError(err);
    }
  }

  @Post(':passengerId/pickup-wait/start')
  async startPickupWait(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Param('passengerId') passengerId: string,
  ) {
    const tenantId = this.extractTenantId(tenantIdHeader);
    try {
      return await this.service.startPickupWait(tenantId, passengerId);
    } catch (err) {
      this.handleError(err);
    }
  }

  @Post(':passengerId/pickup-wait/no-show')
  async markNoShow(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-actor-id') actorId: string | undefined,
    @Param('passengerId') passengerId: string,
  ) {
    const tenantId = this.extractTenantId(tenantIdHeader);
    try {
      return await this.service.closePickupWaitAsNoShow(
        tenantId,
        passengerId,
        actorId ?? 'system',
      );
    } catch (err) {
      this.handleError(err);
    }
  }

  @Post(':passengerId/cancel')
  async cancelPassenger(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-actor-id') actorId: string | undefined,
    @Param('passengerId') passengerId: string,
    @Body() body: unknown,
  ) {
    const tenantId = this.extractTenantId(tenantIdHeader);
    const parsed = cancelSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.message);

    try {
      return await this.service.cancelPassenger(
        tenantId,
        passengerId,
        parsed.data.reason,
        parsed.data.adminException === true,
        actorId ?? 'system',
      );
    } catch (err) {
      this.handleError(err);
    }
  }

  @Post(':passengerId/dropoff/driver-confirm')
  async driverConfirmDropoff(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-actor-id') actorId: string | undefined,
    @Param('passengerId') passengerId: string,
    @Body() body: unknown,
  ) {
    const tenantId = this.extractTenantId(tenantIdHeader);
    const parsed = confirmSchema.safeParse(body ?? {});
    if (!parsed.success) throw new BadRequestException(parsed.error.message);

    try {
      return await this.service.confirmDropoff(
        tenantId,
        passengerId,
        'DRIVER',
        actorId ?? 'system',
        parsed.data.recordedAtDevice ? new Date(parsed.data.recordedAtDevice) : undefined,
      );
    } catch (err) {
      this.handleError(err);
    }
  }

  @Post(':passengerId/dropoff/passenger-confirm')
  async passengerConfirmDropoff(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-actor-id') actorId: string | undefined,
    @Param('passengerId') passengerId: string,
    @Body() body: unknown,
  ) {
    const tenantId = this.extractTenantId(tenantIdHeader);
    const parsed = confirmSchema.safeParse(body ?? {});
    if (!parsed.success) throw new BadRequestException(parsed.error.message);

    try {
      return await this.service.confirmDropoff(
        tenantId,
        passengerId,
        'PASSENGER',
        actorId ?? 'system',
        parsed.data.recordedAtDevice ? new Date(parsed.data.recordedAtDevice) : undefined,
      );
    } catch (err) {
      this.handleError(err);
    }
  }
}
