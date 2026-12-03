import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  NotFoundException,
  Param,
  Post,
  UnprocessableEntityException,
} from '@nestjs/common';
import { z } from 'zod';
import { FleetOperationsService } from '../application/fleet-operations.service';
import { FleetOperationsDomainError } from '../domain/fleet-operations.types';

const SubmitInspectionSchema = z.object({
  inspectionWeek: z.string().regex(/^\d{4}-W(0[1-9]|[1-4]\d|5[0-3])$/),
  driverId: z.string().uuid(),
  odometer: z.number().int().nonnegative(),
  items: z
    .array(
      z.object({
        itemCode: z.string().min(1),
        result: z.enum(['OK', 'ISSUE', 'CRITICAL_FAILURE']),
        severity: z.enum(['NONE', 'NON_CRITICAL', 'CRITICAL']),
        notes: z.string().optional(),
      }),
    )
    .min(1),
});

const ReviewInspectionSchema = z.object({
  decisionStatus: z.enum(['VALID', 'VALID_WITH_FINDINGS', 'FAILED_CRITICAL']),
  notes: z.string().optional(),
});

const OpenHandoverSchema = z.object({
  outgoingDriverId: z.string().uuid(),
  incomingDriverId: z.string().uuid(),
});

const HandoverRecordSchema = z.object({
  driverId: z.string().uuid(),
  odometer: z.number().int().nonnegative(),
  fuelLevel: z.number().int().min(0).max(100),
  damages: z
    .array(
      z.object({
        area: z.string().min(1),
        description: z.string().min(1),
      }),
    )
    .optional(),
});

@Controller()
export class FleetOperationsController {
  constructor(private readonly fleetOpsService: FleetOperationsService) {}

  private requireTenant(tenantId?: string): string {
    if (!tenantId) {
      throw new BadRequestException({ code: 'TENANT_HEADER_REQUIRED', message: 'Missing x-tenant-id header' });
    }
    return tenantId;
  }

  private handleError(err: unknown): never {
    if (err instanceof FleetOperationsDomainError) {
      if (err.code === 'INSPECTION_NOT_FOUND' || err.code === 'HANDOVER_NOT_FOUND') {
        throw new NotFoundException({ code: err.code, message: err.message });
      }
      throw new UnprocessableEntityException({ code: err.code, message: err.message });
    }
    throw err;
  }

  @Post('vehicles/:id/inspections')
  async submitInspection(
    @Headers('x-tenant-id') tenantId: string,
    @Headers('x-actor-id') actorId: string | undefined,
    @Param('id') vehicleId: string,
    @Body() body: unknown,
  ) {
    const parsed = SubmitInspectionSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException({ code: 'VALIDATION_ERROR', issues: parsed.error.issues });
    }
    try {
      return await this.fleetOpsService.submitWeeklyInspection(
        this.requireTenant(tenantId),
        vehicleId,
        parsed.data,
        actorId,
      );
    } catch (err) {
      this.handleError(err);
    }
  }

  @Get('vehicles/:id/inspections')
  async listInspections(@Headers('x-tenant-id') tenantId: string, @Param('id') vehicleId: string) {
    return this.fleetOpsService.listVehicleInspections(this.requireTenant(tenantId), vehicleId);
  }

  @Post('inspections/:id/review')
  async reviewInspection(
    @Headers('x-tenant-id') tenantId: string,
    @Headers('x-actor-id') actorId: string | undefined,
    @Param('id') inspectionId: string,
    @Body() body: unknown,
  ) {
    const parsed = ReviewInspectionSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException({ code: 'VALIDATION_ERROR', issues: parsed.error.issues });
    }
    try {
      return await this.fleetOpsService.reviewInspection(
        this.requireTenant(tenantId),
        inspectionId,
        parsed.data.decisionStatus,
        parsed.data.notes,
        actorId,
      );
    } catch (err) {
      this.handleError(err);
    }
  }

  @Post('vehicles/:id/handovers')
  async openHandover(
    @Headers('x-tenant-id') tenantId: string,
    @Headers('x-actor-id') actorId: string | undefined,
    @Param('id') vehicleId: string,
    @Body() body: unknown,
  ) {
    const parsed = OpenHandoverSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException({ code: 'VALIDATION_ERROR', issues: parsed.error.issues });
    }
    try {
      return await this.fleetOpsService.openHandover(
        this.requireTenant(tenantId),
        vehicleId,
        parsed.data,
        actorId,
      );
    } catch (err) {
      this.handleError(err);
    }
  }

  @Post('handovers/:id/outgoing-record')
  async submitOutgoing(
    @Headers('x-tenant-id') tenantId: string,
    @Param('id') handoverId: string,
    @Body() body: unknown,
  ) {
    const parsed = HandoverRecordSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException({ code: 'VALIDATION_ERROR', issues: parsed.error.issues });
    }
    try {
      return await this.fleetOpsService.submitOutgoingHandoverRecord(
        this.requireTenant(tenantId),
        handoverId,
        parsed.data,
      );
    } catch (err) {
      this.handleError(err);
    }
  }

  @Post('handovers/:id/incoming-record')
  async submitIncoming(
    @Headers('x-tenant-id') tenantId: string,
    @Param('id') handoverId: string,
    @Body() body: unknown,
  ) {
    const parsed = HandoverRecordSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException({ code: 'VALIDATION_ERROR', issues: parsed.error.issues });
    }
    try {
      return await this.fleetOpsService.submitIncomingHandoverRecord(
        this.requireTenant(tenantId),
        handoverId,
        parsed.data,
      );
    } catch (err) {
      this.handleError(err);
    }
  }

  @Get('handovers/:id')
  async getHandover(@Headers('x-tenant-id') tenantId: string, @Param('id') handoverId: string) {
    try {
      return await this.fleetOpsService.getHandover(this.requireTenant(tenantId), handoverId);
    } catch (err) {
      this.handleError(err);
    }
  }
}
