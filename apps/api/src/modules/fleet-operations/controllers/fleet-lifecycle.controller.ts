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
import { FleetLifecycleService } from '../application/fleet-lifecycle.service';
import { FleetOperationsDomainError } from '../domain/fleet-operations.types';

const DecimalStringSchema = z.string().regex(/^\d+(\.\d{1,4})?$/);

const RecordRefuelingSchema = z.object({
  driverId: z.string().uuid(),
  liters: z.string().regex(/^\d+(\.\d{1,3})?$/),
  totalAmount: DecimalStringSchema,
  currencyCode: z.string().length(3).optional(),
  odometer: z.number().int().nonnegative(),
  supplierName: z.string().optional(),
  latitude: z.number().min(-90).max(90).optional(),
  longitude: z.number().min(-180).max(180).optional(),
  occurredAt: z.string().datetime().optional(),
});

const ReviewRefuelingSchema = z.object({
  status: z.enum(['APPROVED', 'FLAGGED', 'REJECTED']),
});

const MaintenancePlanSchema = z.object({
  name: z.string().min(2),
  mileageInterval: z.number().int().positive().optional(),
  timeIntervalDays: z.number().int().positive().optional(),
  warningThresholds: z.record(z.string(), z.unknown()).optional(),
  criticalThreshold: z.record(z.string(), z.unknown()).optional(),
});

const CreateMaintenanceEventSchema = z.object({
  vehicleId: z.string().uuid(),
  maintenancePlanId: z.string().uuid().optional(),
  eventType: z.enum(['PREVENTIVE', 'CORRECTIVE']),
  scheduledAt: z.string().datetime().optional(),
  putVehicleInMaintenance: z.boolean().optional(),
  notes: z.string().optional(),
  currencyCode: z.string().length(3).optional(),
});

const CompleteMaintenanceEventSchema = z.object({
  odometer: z.number().int().nonnegative().optional(),
  costAmount: DecimalStringSchema,
  notes: z.string().optional(),
  releaseVehicleToAvailable: z.boolean().optional(),
});

const DocumentAlertPolicySchema = z.object({
  documentScope: z.enum(['VEHICLE', 'DRIVER']),
  documentType: z.string().min(2),
  daysBefore: z.array(z.number().int().positive()).min(1),
  autoBlockOnExpiry: z.boolean(),
});

@Controller()
export class FleetLifecycleController {
  constructor(private readonly lifecycleService: FleetLifecycleService) {}

  private requireTenant(tenantId?: string): string {
    if (!tenantId) {
      throw new BadRequestException({ code: 'TENANT_HEADER_REQUIRED', message: 'Missing x-tenant-id header' });
    }
    return tenantId;
  }

  private handleError(err: unknown): never {
    if (err instanceof FleetOperationsDomainError) {
      if (
        err.code === 'VEHICLE_NOT_FOUND' ||
        err.code === 'REFUELING_NOT_FOUND' ||
        err.code === 'MAINTENANCE_EVENT_NOT_FOUND'
      ) {
        throw new NotFoundException({ code: err.code, message: err.message });
      }
      throw new UnprocessableEntityException({ code: err.code, message: err.message });
    }
    throw err;
  }

  @Post('vehicles/:id/refuelings')
  async recordRefueling(
    @Headers('x-tenant-id') tenantId: string,
    @Headers('x-actor-id') actorId: string | undefined,
    @Param('id') vehicleId: string,
    @Body() body: unknown,
  ) {
    const parsed = RecordRefuelingSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException({ code: 'VALIDATION_ERROR', issues: parsed.error.issues });
    }
    try {
      return await this.lifecycleService.recordRefueling(
        this.requireTenant(tenantId),
        vehicleId,
        {
          ...parsed.data,
          occurredAt: parsed.data.occurredAt ? new Date(parsed.data.occurredAt) : undefined,
        },
        actorId,
      );
    } catch (err) {
      this.handleError(err);
    }
  }

  @Get('vehicles/:id/refuelings')
  async listRefuelings(@Headers('x-tenant-id') tenantId: string, @Param('id') vehicleId: string) {
    return this.lifecycleService.listRefuelings(this.requireTenant(tenantId), vehicleId);
  }

  @Post('refuelings/:id/review')
  async reviewRefueling(
    @Headers('x-tenant-id') tenantId: string,
    @Headers('x-actor-id') actorId: string | undefined,
    @Param('id') refuelingId: string,
    @Body() body: unknown,
  ) {
    const parsed = ReviewRefuelingSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException({ code: 'VALIDATION_ERROR', issues: parsed.error.issues });
    }
    try {
      return await this.lifecycleService.reviewRefueling(
        this.requireTenant(tenantId),
        refuelingId,
        parsed.data.status,
        actorId,
      );
    } catch (err) {
      this.handleError(err);
    }
  }

  @Post('vehicles/:id/maintenance-plans')
  async createMaintenancePlan(
    @Headers('x-tenant-id') tenantId: string,
    @Param('id') vehicleId: string,
    @Body() body: unknown,
  ) {
    const parsed = MaintenancePlanSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException({ code: 'VALIDATION_ERROR', issues: parsed.error.issues });
    }
    return this.lifecycleService.createMaintenancePlan(
      this.requireTenant(tenantId),
      vehicleId,
      parsed.data,
    );
  }

  @Post('maintenance-events')
  async createMaintenanceEvent(@Headers('x-tenant-id') tenantId: string, @Body() body: unknown) {
    const parsed = CreateMaintenanceEventSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException({ code: 'VALIDATION_ERROR', issues: parsed.error.issues });
    }
    return this.lifecycleService.createMaintenanceEvent(this.requireTenant(tenantId), {
      ...parsed.data,
      scheduledAt: parsed.data.scheduledAt ? new Date(parsed.data.scheduledAt) : undefined,
    });
  }

  @Post('maintenance-events/:id/complete')
  async completeMaintenanceEvent(
    @Headers('x-tenant-id') tenantId: string,
    @Param('id') eventId: string,
    @Body() body: unknown,
  ) {
    const parsed = CompleteMaintenanceEventSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException({ code: 'VALIDATION_ERROR', issues: parsed.error.issues });
    }
    try {
      return await this.lifecycleService.completeMaintenanceEvent(
        this.requireTenant(tenantId),
        eventId,
        parsed.data,
      );
    } catch (err) {
      this.handleError(err);
    }
  }

  @Get('vehicles/:id/maintenance')
  async getVehicleMaintenanceAndCosts(
    @Headers('x-tenant-id') tenantId: string,
    @Param('id') vehicleId: string,
  ) {
    return this.lifecycleService.getVehicleMaintenanceAndCosts(
      this.requireTenant(tenantId),
      vehicleId,
    );
  }

  @Put('fleet/compliance/alert-policies')
  async configureAlertPolicy(@Headers('x-tenant-id') tenantId: string, @Body() body: unknown) {
    const parsed = DocumentAlertPolicySchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException({ code: 'VALIDATION_ERROR', issues: parsed.error.issues });
    }
    return this.lifecycleService.configureDocumentAlertPolicy(
      this.requireTenant(tenantId),
      parsed.data,
    );
  }

  @Post('fleet/compliance/evaluate-expiry')
  async evaluateExpiry(@Headers('x-tenant-id') tenantId: string) {
    return this.lifecycleService.evaluateDocumentExpiry(this.requireTenant(tenantId));
  }
}
