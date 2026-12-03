import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  NotFoundException,
  Param,
  Post,
  Put,
  UnprocessableEntityException,
} from '@nestjs/common';
import { z } from 'zod';
import { ServiceGeofenceExecutionService } from '../application/service-geofence-execution.service';
import { WorkServiceDomainError } from '../domain/work-service.types';

const StartExecutionSchema = z.object({
  employeeId: z.string().uuid(),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  accuracyM: z.number().nonnegative().optional(),
  deviceRecordedAt: z.string().datetime().optional(),
  transportDelayEvidenceTripId: z.string().uuid().optional(),
});

const CompleteExecutionSchema = z.object({
  employeeId: z.string().uuid().optional(),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  accuracyM: z.number().nonnegative().optional(),
  deviceRecordedAt: z.string().datetime().optional(),
  adminExceptionReason: z.string().min(3).optional(),
});

const GeofenceEventSchema = z.object({
  eventType: z.enum(['EXIT', 'RETURN']),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  accuracyM: z.number().nonnegative().optional(),
  outsideDurationSeconds: z.number().nonnegative().optional(),
  deviceRecordedAt: z.string().datetime().optional(),
  transportDelayEvidenceTripId: z.string().uuid().optional(),
  reason: z.string().optional(),
});

const EscalationPolicySchema = z.object({
  notifyAfterSeconds: z.number().int().nonnegative(),
  escalateAfterSeconds: z.number().int().nonnegative(),
  notifySupervisor: z.boolean(),
  notifyClientCompany: z.boolean(),
});

@Controller('work-services')
export class ServiceGeofenceController {
  constructor(private readonly geofenceService: ServiceGeofenceExecutionService) {}

  private requireTenant(tenantId?: string): string {
    if (!tenantId) {
      throw new BadRequestException({ code: 'TENANT_HEADER_REQUIRED', message: 'Missing x-tenant-id header' });
    }
    return tenantId;
  }

  private handleError(err: unknown): never {
    if (err instanceof WorkServiceDomainError) {
      if (err.code === 'WORK_SERVICE_NOT_FOUND') {
        throw new NotFoundException({ code: err.code, message: err.message });
      }
      throw new UnprocessableEntityException({ code: err.code, message: err.message });
    }
    throw err;
  }

  @Put('escalation-policies/:clientCompanyId')
  async configureEscalationPolicy(
    @Headers('x-tenant-id') tenantId: string,
    @Headers('x-actor-id') actorId: string | undefined,
    @Param('clientCompanyId') clientCompanyId: string,
    @Body() body: unknown,
  ) {
    const parsed = EscalationPolicySchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException({ code: 'VALIDATION_ERROR', issues: parsed.error.issues });
    }
    try {
      return await this.geofenceService.configureEscalationPolicy(
        this.requireTenant(tenantId),
        clientCompanyId,
        parsed.data,
        actorId,
      );
    } catch (err) {
      this.handleError(err);
    }
  }

  @Post(':id/start')
  async startService(
    @Headers('x-tenant-id') tenantId: string,
    @Headers('x-actor-id') actorId: string | undefined,
    @Param('id') workServiceId: string,
    @Body() body: unknown,
  ) {
    const parsed = StartExecutionSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException({ code: 'VALIDATION_ERROR', issues: parsed.error.issues });
    }
    try {
      return await this.geofenceService.startService(
        this.requireTenant(tenantId),
        workServiceId,
        {
          ...parsed.data,
          deviceRecordedAt: parsed.data.deviceRecordedAt
            ? new Date(parsed.data.deviceRecordedAt)
            : undefined,
        },
        actorId,
      );
    } catch (err) {
      this.handleError(err);
    }
  }

  @Post(':id/complete-execution')
  async completeExecution(
    @Headers('x-tenant-id') tenantId: string,
    @Headers('x-actor-id') actorId: string | undefined,
    @Param('id') workServiceId: string,
    @Body() body: unknown,
  ) {
    const parsed = CompleteExecutionSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException({ code: 'VALIDATION_ERROR', issues: parsed.error.issues });
    }
    try {
      return await this.geofenceService.completeServiceExecution(
        this.requireTenant(tenantId),
        workServiceId,
        {
          ...parsed.data,
          deviceRecordedAt: parsed.data.deviceRecordedAt
            ? new Date(parsed.data.deviceRecordedAt)
            : undefined,
        },
        actorId,
      );
    } catch (err) {
      this.handleError(err);
    }
  }

  @Post(':id/geofence-events')
  async recordGeofenceEvent(
    @Headers('x-tenant-id') tenantId: string,
    @Headers('x-actor-id') actorId: string | undefined,
    @Param('id') workServiceId: string,
    @Body() body: unknown,
  ) {
    const parsed = GeofenceEventSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException({ code: 'VALIDATION_ERROR', issues: parsed.error.issues });
    }
    try {
      return await this.geofenceService.recordGeofenceTransition(
        this.requireTenant(tenantId),
        workServiceId,
        {
          ...parsed.data,
          deviceRecordedAt: parsed.data.deviceRecordedAt
            ? new Date(parsed.data.deviceRecordedAt)
            : undefined,
        },
        actorId,
      );
    } catch (err) {
      this.handleError(err);
    }
  }

  @Get(':id/geofence-events')
  async listGeofenceEvents(
    @Headers('x-tenant-id') tenantId: string,
    @Param('id') workServiceId: string,
  ) {
    return this.geofenceService.listGeofenceEvents(this.requireTenant(tenantId), workServiceId);
  }
}
