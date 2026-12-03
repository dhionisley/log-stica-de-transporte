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
import { TrackingManagementService } from '../application/tracking-management.service';
import { TrackingDomainError } from '../domain/tracking.types';

const OpenSessionSchema = z.object({
  subjectType: z.enum(['VEHICLE', 'DRIVER', 'EMPLOYEE']),
  subjectId: z.string().uuid(),
  contextType: z.enum(['TRIP', 'WORK_SERVICE']),
  contextId: z.string().uuid(),
  vehicleId: z.string().uuid().optional(),
  authorizationReason: z.string().min(3),
});

const IngestBatchSchema = z.object({
  sessionId: z.string().uuid(),
  source: z.enum(['MOBILE_DRIVER', 'MOBILE_EMPLOYEE', 'TELEMETRY_DEVICE']).optional(),
  positions: z
    .array(
      z.object({
        positionId: z.string().uuid(),
        recordedAt: z.string().datetime(),
        lat: z.number().min(-90).max(90),
        lng: z.number().min(-180).max(180),
        accuracyM: z.number().nonnegative().optional(),
        speedMps: z.number().nonnegative().optional(),
        headingDeg: z.number().min(0).max(360).optional(),
        deviceId: z.string().uuid().optional(),
        sequenceNo: z.number().int().optional(),
        metadata: z.record(z.string(), z.unknown()).optional(),
      }),
    )
    .max(200),
});

@Controller('tracking')
export class TrackingController {
  constructor(private readonly trackingService: TrackingManagementService) {}

  private requireTenant(tenantId?: string): string {
    if (!tenantId) {
      throw new BadRequestException({ code: 'TENANT_HEADER_REQUIRED', message: 'Missing x-tenant-id header' });
    }
    return tenantId;
  }

  private handleError(err: unknown): never {
    if (err instanceof TrackingDomainError) {
      if (err.code === 'PASSENGER_VEHICLE_VISIBILITY_DENIED') {
        throw new ForbiddenException({ code: err.code, message: err.message });
      }
      if (err.code === 'TRACKING_SESSION_NOT_FOUND') {
        throw new NotFoundException({ code: err.code, message: err.message });
      }
      throw new UnprocessableEntityException({ code: err.code, message: err.message });
    }
    throw err;
  }

  @Post('sessions/open')
  async openSession(
    @Headers('x-tenant-id') tenantId: string,
    @Headers('x-actor-id') actorId: string | undefined,
    @Body() body: unknown,
  ) {
    const tid = this.requireTenant(tenantId);
    const parsed = OpenSessionSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException({ code: 'VALIDATION_ERROR', issues: parsed.error.issues });
    }
    try {
      return await this.trackingService.openSession(tid, parsed.data, actorId);
    } catch (err) {
      this.handleError(err);
    }
  }

  @Post('sessions/:id/close')
  async closeSession(
    @Headers('x-tenant-id') tenantId: string,
    @Headers('x-actor-id') actorId: string | undefined,
    @Param('id') sessionId: string,
  ) {
    const tid = this.requireTenant(tenantId);
    try {
      return await this.trackingService.closeSession(tid, sessionId, actorId);
    } catch (err) {
      this.handleError(err);
    }
  }

  @Get('sessions/:id')
  async getSession(@Headers('x-tenant-id') tenantId: string, @Param('id') sessionId: string) {
    const tid = this.requireTenant(tenantId);
    try {
      return await this.trackingService.getSession(tid, sessionId);
    } catch (err) {
      this.handleError(err);
    }
  }

  @Post('positions')
  async ingestPositions(@Headers('x-tenant-id') tenantId: string, @Body() body: unknown) {
    const tid = this.requireTenant(tenantId);
    const parsed = IngestBatchSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException({ code: 'VALIDATION_ERROR', issues: parsed.error.issues });
    }
    try {
      return await this.trackingService.ingestPositions(tid, {
        sessionId: parsed.data.sessionId,
        source: parsed.data.source,
        positions: parsed.data.positions.map((p) => ({
          positionId: p.positionId,
          recordedAtDevice: new Date(p.recordedAt),
          latitude: p.lat,
          longitude: p.lng,
          accuracyM: p.accuracyM,
          speedMps: p.speedMps,
          headingDeg: p.headingDeg,
          deviceId: p.deviceId,
          sequenceNo: p.sequenceNo,
          metadata: p.metadata,
        })),
      });
    } catch (err) {
      this.handleError(err);
    }
  }

  @Get('sessions/:id/trajectory')
  async getTrajectory(
    @Headers('x-tenant-id') tenantId: string,
    @Param('id') sessionId: string,
    @Query('limit') limit?: string,
  ) {
    const tid = this.requireTenant(tenantId);
    const parsedLimit = limit ? Math.min(2000, Math.max(1, Number.parseInt(limit, 10) || 500)) : 500;
    try {
      return await this.trackingService.getSessionTrajectory(tid, sessionId, parsedLimit);
    } catch (err) {
      this.handleError(err);
    }
  }

  @Get('passenger/current-vehicle')
  async getPassengerVehicle(
    @Headers('x-tenant-id') tenantId: string,
    @Query('employeeId') employeeId: string,
    @Query('vehicleId') vehicleId?: string,
  ) {
    const tid = this.requireTenant(tenantId);
    if (!employeeId || !z.string().uuid().safeParse(employeeId).success) {
      throw new BadRequestException({ code: 'INVALID_EMPLOYEE_ID', message: 'Valid employeeId UUID required' });
    }
    try {
      return await this.trackingService.getPassengerCurrentVehiclePosition(
        tid,
        employeeId,
        vehicleId,
      );
    } catch (err) {
      this.handleError(err);
    }
  }
}
