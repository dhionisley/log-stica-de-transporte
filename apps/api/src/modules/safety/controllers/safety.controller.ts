import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  NotFoundException,
  Param,
  Post,
  Query,
  UnprocessableEntityException,
} from '@nestjs/common';
import { z } from 'zod';
import { SafetyManagementService } from '../application/safety-management.service';
import { type OccurrenceStatus, SafetyDomainError } from '../domain/safety.types';

const OpenOccurrenceSchema = z.object({
  tripId: z.string().uuid().optional(),
  vehicleId: z.string().uuid().optional(),
  driverId: z.string().uuid().optional(),
  employeeId: z.string().uuid().optional(),
  category: z.enum([
    'MECHANICAL_BREAKDOWN',
    'TRAFFIC_DELAY',
    'ACCIDENT',
    'PASSENGER_INCIDENT',
    'ROUTE_DEVIATION',
    'SECURITY',
    'OTHER',
  ]),
  severity: z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']),
  description: z.string().min(3),
  latitude: z.number().min(-90).max(90).optional(),
  longitude: z.number().min(-180).max(180).optional(),
});

const NotesSchema = z.object({
  notes: z.string().optional(),
});

const TriggerSosSchema = z.object({
  clientEventId: z.string().uuid(),
  initiatorType: z.enum(['DRIVER', 'PASSENGER', 'OPERATOR']),
  initiatorId: z.string().uuid(),
  tripId: z.string().uuid().optional(),
  workServiceId: z.string().uuid().optional(),
  vehicleId: z.string().uuid().optional(),
  driverId: z.string().uuid().optional(),
  latitude: z.number().min(-90).max(90).optional(),
  longitude: z.number().min(-180).max(180).optional(),
  notes: z.string().optional(),
});

@Controller()
export class SafetyController {
  constructor(private readonly safetyService: SafetyManagementService) {}

  private requireTenant(tenantId?: string): string {
    if (!tenantId) {
      throw new BadRequestException({ code: 'TENANT_HEADER_REQUIRED', message: 'Missing x-tenant-id header' });
    }
    return tenantId;
  }

  private handleError(err: unknown): never {
    if (err instanceof SafetyDomainError) {
      if (err.code === 'OCCURRENCE_NOT_FOUND' || err.code === 'EMERGENCY_NOT_FOUND') {
        throw new NotFoundException({ code: err.code, message: err.message });
      }
      throw new UnprocessableEntityException({ code: err.code, message: err.message });
    }
    throw err;
  }

  @Post('occurrences')
  async openOccurrence(
    @Headers('x-tenant-id') tenantId: string,
    @Headers('x-actor-id') actorId: string | undefined,
    @Body() body: unknown,
  ) {
    const parsed = OpenOccurrenceSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException({ code: 'VALIDATION_ERROR', issues: parsed.error.issues });
    }
    try {
      return await this.safetyService.openOccurrence(
        this.requireTenant(tenantId),
        parsed.data,
        actorId,
      );
    } catch (err) {
      this.handleError(err);
    }
  }

  @Get('occurrences')
  async listOccurrences(
    @Headers('x-tenant-id') tenantId: string,
    @Query('status') status?: OccurrenceStatus,
  ) {
    return this.safetyService.listOccurrences(this.requireTenant(tenantId), status);
  }

  @Get('occurrences/:id')
  async getOccurrence(@Headers('x-tenant-id') tenantId: string, @Param('id') id: string) {
    try {
      return await this.safetyService.getOccurrence(this.requireTenant(tenantId), id);
    } catch (err) {
      this.handleError(err);
    }
  }

  @Post('occurrences/:id/acknowledge')
  async acknowledgeOccurrence(
    @Headers('x-tenant-id') tenantId: string,
    @Headers('x-actor-id') actorId: string | undefined,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const parsed = NotesSchema.safeParse(body ?? {});
    try {
      return await this.safetyService.transitionOccurrence(
        this.requireTenant(tenantId),
        id,
        'ACKNOWLEDGE',
        parsed.success ? parsed.data.notes : undefined,
        actorId,
      );
    } catch (err) {
      this.handleError(err);
    }
  }

  @Post('occurrences/:id/resolve')
  async resolveOccurrence(
    @Headers('x-tenant-id') tenantId: string,
    @Headers('x-actor-id') actorId: string | undefined,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const parsed = NotesSchema.safeParse(body ?? {});
    try {
      return await this.safetyService.transitionOccurrence(
        this.requireTenant(tenantId),
        id,
        'RESOLVE',
        parsed.success ? parsed.data.notes : undefined,
        actorId,
      );
    } catch (err) {
      this.handleError(err);
    }
  }

  @Post('occurrences/:id/close')
  async closeOccurrence(
    @Headers('x-tenant-id') tenantId: string,
    @Headers('x-actor-id') actorId: string | undefined,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const parsed = NotesSchema.safeParse(body ?? {});
    try {
      return await this.safetyService.transitionOccurrence(
        this.requireTenant(tenantId),
        id,
        'CLOSE',
        parsed.success ? parsed.data.notes : undefined,
        actorId,
      );
    } catch (err) {
      this.handleError(err);
    }
  }

  @Post('emergencies/sos')
  async triggerSos(@Headers('x-tenant-id') tenantId: string, @Body() body: unknown) {
    const parsed = TriggerSosSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException({ code: 'VALIDATION_ERROR', issues: parsed.error.issues });
    }
    try {
      return await this.safetyService.triggerSos(this.requireTenant(tenantId), parsed.data);
    } catch (err) {
      this.handleError(err);
    }
  }

  @Get('emergencies/:id')
  async getEmergency(@Headers('x-tenant-id') tenantId: string, @Param('id') id: string) {
    try {
      return await this.safetyService.getEmergency(this.requireTenant(tenantId), id);
    } catch (err) {
      this.handleError(err);
    }
  }

  @Post('emergencies/:id/acknowledge')
  async acknowledgeEmergency(
    @Headers('x-tenant-id') tenantId: string,
    @Headers('x-actor-id') actorId: string | undefined,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const parsed = NotesSchema.safeParse(body ?? {});
    try {
      return await this.safetyService.transitionEmergency(
        this.requireTenant(tenantId),
        id,
        'ACKNOWLEDGE',
        parsed.success ? parsed.data.notes : undefined,
        actorId,
      );
    } catch (err) {
      this.handleError(err);
    }
  }

  @Post('emergencies/:id/resolve')
  async resolveEmergency(
    @Headers('x-tenant-id') tenantId: string,
    @Headers('x-actor-id') actorId: string | undefined,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const parsed = NotesSchema.safeParse(body ?? {});
    try {
      return await this.safetyService.transitionEmergency(
        this.requireTenant(tenantId),
        id,
        'RESOLVE',
        parsed.success ? parsed.data.notes : undefined,
        actorId,
      );
    } catch (err) {
      this.handleError(err);
    }
  }

  @Post('emergencies/:id/close')
  async closeEmergency(
    @Headers('x-tenant-id') tenantId: string,
    @Headers('x-actor-id') actorId: string | undefined,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const parsed = NotesSchema.safeParse(body ?? {});
    try {
      return await this.safetyService.transitionEmergency(
        this.requireTenant(tenantId),
        id,
        'CLOSE',
        parsed.success ? parsed.data.notes : undefined,
        actorId,
      );
    } catch (err) {
      this.handleError(err);
    }
  }
}
