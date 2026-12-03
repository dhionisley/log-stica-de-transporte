import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  NotFoundException,
  Param,
  Post,
  Query,
  UnprocessableEntityException,
} from '@nestjs/common';
import { z } from 'zod';
import { OperationsCenterService } from '../application/operations-center.service';
import { RealtimeGatewayService } from '../application/realtime-gateway.service';
import {
  type OperationalAlertStatus,
  OperationsCenterDomainError,
} from '../domain/operations-center.types';

const OpenAlertSchema = z.object({
  tripId: z.string().uuid().optional(),
  vehicleId: z.string().uuid().optional(),
  alertType: z.enum([
    'ROUTE_DELAY',
    'NO_SHOW',
    'UNEXPECTED_STOP',
    'SIGNAL_LOST',
    'BOARDING_CONTESTED',
    'GEOFENCE_EXIT',
  ]),
  severity: z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']),
  evidence: z.record(z.string(), z.unknown()).optional(),
});

const ResolveAlertSchema = z.object({
  resolutionNote: z.string().min(3),
});

const PurgePositionsSchema = z.object({
  retentionDays: z.number().int().min(1).max(3650),
});

const AuthorizeSubSchema = z.object({
  channel: z.string().min(3),
  actorRole: z.enum(['OPERATOR', 'ADMIN', 'DRIVER', 'PASSENGER']),
  actorSubjectId: z.string().uuid(),
});

@Controller()
export class OperationsCenterController {
  constructor(
    private readonly opsService: OperationsCenterService,
    private readonly realtimeService: RealtimeGatewayService,
  ) {}

  private requireTenant(tenantId?: string): string {
    if (!tenantId) {
      throw new BadRequestException({ code: 'TENANT_HEADER_REQUIRED', message: 'Missing x-tenant-id header' });
    }
    return tenantId;
  }

  private handleError(err: unknown): never {
    if (err instanceof OperationsCenterDomainError) {
      if (err.code === 'REALTIME_SUBSCRIPTION_DENIED') {
        throw new ForbiddenException({ code: err.code, message: err.message });
      }
      if (err.code === 'ALERT_NOT_FOUND' || err.code === 'TRIP_NOT_FOUND') {
        throw new NotFoundException({ code: err.code, message: err.message });
      }
      throw new UnprocessableEntityException({ code: err.code, message: err.message });
    }
    throw err;
  }

  @Get('operations/overview')
  async getOverview(@Headers('x-tenant-id') tenantId: string) {
    return this.opsService.getOverview(this.requireTenant(tenantId));
  }

  @Get('operations/trips')
  async listActiveTrips(@Headers('x-tenant-id') tenantId: string) {
    return this.opsService.listActiveTrips(this.requireTenant(tenantId));
  }

  @Get('operations/vehicles')
  async listFleetMap(@Headers('x-tenant-id') tenantId: string) {
    return this.opsService.listFleetMap(this.requireTenant(tenantId));
  }

  @Get('operations/trips/:id/context')
  async getTripContext(@Headers('x-tenant-id') tenantId: string, @Param('id') tripId: string) {
    try {
      return await this.opsService.getTripContext(this.requireTenant(tenantId), tripId);
    } catch (err) {
      this.handleError(err);
    }
  }

  @Get('operations/alerts')
  async listAlerts(
    @Headers('x-tenant-id') tenantId: string,
    @Query('status') status?: OperationalAlertStatus,
  ) {
    return this.opsService.listAlerts(this.requireTenant(tenantId), status);
  }

  @Post('operations/alerts')
  async openAlert(
    @Headers('x-tenant-id') tenantId: string,
    @Headers('x-actor-id') actorId: string | undefined,
    @Body() body: unknown,
  ) {
    const tid = this.requireTenant(tenantId);
    const parsed = OpenAlertSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException({ code: 'VALIDATION_ERROR', issues: parsed.error.issues });
    }
    try {
      return await this.opsService.openAlert(tid, parsed.data, actorId);
    } catch (err) {
      this.handleError(err);
    }
  }

  @Post('operations/alerts/:id/acknowledge')
  async acknowledgeAlert(
    @Headers('x-tenant-id') tenantId: string,
    @Headers('x-actor-id') actorId: string | undefined,
    @Param('id') alertId: string,
  ) {
    try {
      return await this.opsService.acknowledgeAlert(this.requireTenant(tenantId), alertId, actorId);
    } catch (err) {
      this.handleError(err);
    }
  }

  @Post('operations/alerts/:id/resolve')
  async resolveAlert(
    @Headers('x-tenant-id') tenantId: string,
    @Headers('x-actor-id') actorId: string | undefined,
    @Param('id') alertId: string,
    @Body() body: unknown,
  ) {
    const parsed = ResolveAlertSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException({ code: 'VALIDATION_ERROR', issues: parsed.error.issues });
    }
    try {
      return await this.opsService.resolveAlert(
        this.requireTenant(tenantId),
        alertId,
        parsed.data.resolutionNote,
        actorId,
      );
    } catch (err) {
      this.handleError(err);
    }
  }

  @Post('operations/retention/purge-positions')
  async purgePositions(
    @Headers('x-tenant-id') tenantId: string,
    @Headers('x-actor-id') actorId: string | undefined,
    @Body() body: unknown,
  ) {
    const parsed = PurgePositionsSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException({ code: 'VALIDATION_ERROR', issues: parsed.error.issues });
    }
    try {
      return await this.opsService.configureAndPurgePositions(
        this.requireTenant(tenantId),
        parsed.data.retentionDays,
        actorId,
      );
    } catch (err) {
      this.handleError(err);
    }
  }

  @Post('realtime/subscriptions/authorize')
  async authorizeSubscription(
    @Headers('x-tenant-id') tenantId: string,
    @Body() body: unknown,
  ) {
    const parsed = AuthorizeSubSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException({ code: 'VALIDATION_ERROR', issues: parsed.error.issues });
    }
    try {
      return await this.realtimeService.authorizeSubscription(
        this.requireTenant(tenantId),
        parsed.data,
      );
    } catch (err) {
      this.handleError(err);
    }
  }
}
