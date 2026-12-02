import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { z } from 'zod';
import {
  TripManagementService,
  TripNotFoundError,
  TripReferenceNotFoundError,
  TripStopNotFoundError,
  type DriverAssignmentResponseDto,
  type TripResponseDto,
  type TripStopResponseDto,
  type VehicleAssignmentResponseDto,
} from '../application/trip-management.service';
import {
  type SegmentCapacityProjection,
  TripConfirmationGuardError,
  TripDomainError,
} from '../domain/trip.types';

const planTripSchema = z.object({
  clientCompanyId: z.string().uuid().optional(),
  sourceRequestId: z.string().uuid().optional(),
  plannedStartAt: z.string().datetime(),
  plannedEndAt: z.string().datetime(),
  driverId: z.string().uuid().optional(),
  vehicleId: z.string().uuid().optional(),
  stops: z
    .array(
      z.object({
        sequenceNo: z.coerce.number().int().positive(),
        stopType: z.enum(['PICKUP', 'DROPOFF', 'MIXED', 'WAYPOINT']),
        locationSnapshot: z.record(z.string(), z.unknown()).default({}),
        point: z.object({
          latitude: z.coerce.number().min(-90).max(90),
          longitude: z.coerce.number().min(-180).max(180),
        }),
        plannedArrivalAt: z.string().datetime().optional(),
      }),
    )
    .min(2),
  passengers: z
    .array(
      z.object({
        employeeId: z.string().uuid(),
        pickupSequenceNo: z.coerce.number().int().positive(),
        dropoffSequenceNo: z.coerce.number().int().positive(),
        seatUnits: z.coerce.number().int().positive().optional(),
      }),
    )
    .default([]),
});

const assignResourceSchema = z.object({
  resourceId: z.string().uuid(),
  reason: z.string().trim().optional(),
});

const cancelTripSchema = z.object({
  reason: z.string().trim().optional(),
});

const terminateTripSchema = z.object({
  reason: z.string().trim().min(1),
});

const listTripsFilterSchema = z.object({
  clientCompanyId: z.string().uuid().optional(),
  status: z
    .enum(['DRAFT', 'PLANNED', 'CONFIRMED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED', 'TERMINATED'])
    .optional(),
  fromDate: z.string().datetime().optional(),
  toDate: z.string().datetime().optional(),
  limit: z.coerce.number().int().positive().max(100).optional(),
  offset: z.coerce.number().int().nonnegative().optional(),
});

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Controller('trips')
export class TripController {
  constructor(private readonly service: TripManagementService) {}

  private extractTenantId(tenantIdHeader?: string): string {
    if (!tenantIdHeader || !UUID_REGEX.test(tenantIdHeader)) {
      throw new BadRequestException('Valid x-tenant-id header is required');
    }
    return tenantIdHeader;
  }

  private extractScopedCompanyId(companyHeader?: string): string | undefined {
    if (!companyHeader) return undefined;
    if (!UUID_REGEX.test(companyHeader)) {
      throw new BadRequestException('x-client-company-id must be a valid UUID');
    }
    return companyHeader;
  }

  @Post('plan')
  @HttpCode(HttpStatus.CREATED)
  async plan(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-client-company-id') companyHeader: string | undefined,
    @Headers('x-actor-id') actorIdHeader: string | undefined,
    @Body() body: unknown,
  ): Promise<TripResponseDto> {
    const tenantId = this.extractTenantId(tenantIdHeader);
    const scopedCompanyId = this.extractScopedCompanyId(companyHeader);

    const parsed = planTripSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues.map((i) => i.message).join(', '));
    }

    try {
      return await this.service.planTrip(
        tenantId,
        parsed.data,
        actorIdHeader ?? 'system',
        scopedCompanyId,
      );
    } catch (err) {
      if (err instanceof TripReferenceNotFoundError) {
        throw new NotFoundException(err.message);
      }
      if (err instanceof TripDomainError) {
        throw new BadRequestException(err.message);
      }
      throw err;
    }
  }

  @Get()
  async list(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-client-company-id') companyHeader: string | undefined,
    @Query() query: unknown,
  ): Promise<{ items: TripResponseDto[]; total: number }> {
    const tenantId = this.extractTenantId(tenantIdHeader);
    const scopedCompanyId = this.extractScopedCompanyId(companyHeader);

    const parsed = listTripsFilterSchema.safeParse(query);
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues.map((i) => i.message).join(', '));
    }

    return await this.service.list(
      tenantId,
      {
        ...parsed.data,
        fromDate: parsed.data.fromDate ? new Date(parsed.data.fromDate) : undefined,
        toDate: parsed.data.toDate ? new Date(parsed.data.toDate) : undefined,
      },
      scopedCompanyId,
    );
  }

  @Get(':id')
  async findById(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-client-company-id') companyHeader: string | undefined,
    @Param('id') id: string,
  ): Promise<TripResponseDto> {
    const tenantId = this.extractTenantId(tenantIdHeader);
    const scopedCompanyId = this.extractScopedCompanyId(companyHeader);

    try {
      return await this.service.findById(tenantId, id, scopedCompanyId);
    } catch (err) {
      if (err instanceof TripNotFoundError) {
        throw new NotFoundException(err.message);
      }
      throw err;
    }
  }

  @Post(':id/assign-driver')
  async assignDriver(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-actor-id') actorIdHeader: string | undefined,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<DriverAssignmentResponseDto> {
    const tenantId = this.extractTenantId(tenantIdHeader);
    const parsed = assignResourceSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues.map((i) => i.message).join(', '));
    }

    try {
      return await this.service.assignDriver(tenantId, id, parsed.data, actorIdHeader ?? 'system');
    } catch (err) {
      if (err instanceof TripNotFoundError || err instanceof TripReferenceNotFoundError) {
        throw new NotFoundException(err.message);
      }
      if (err instanceof TripDomainError) {
        throw new ConflictException(err.message);
      }
      throw err;
    }
  }

  @Post(':id/assign-vehicle')
  async assignVehicle(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-actor-id') actorIdHeader: string | undefined,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<VehicleAssignmentResponseDto> {
    const tenantId = this.extractTenantId(tenantIdHeader);
    const parsed = assignResourceSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues.map((i) => i.message).join(', '));
    }

    try {
      return await this.service.assignVehicle(tenantId, id, parsed.data, actorIdHeader ?? 'system');
    } catch (err) {
      if (err instanceof TripNotFoundError || err instanceof TripReferenceNotFoundError) {
        throw new NotFoundException(err.message);
      }
      if (err instanceof TripDomainError) {
        throw new ConflictException(err.message);
      }
      throw err;
    }
  }

  @Post(':id/confirm')
  async confirm(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-actor-id') actorIdHeader: string | undefined,
    @Param('id') id: string,
  ): Promise<TripResponseDto> {
    const tenantId = this.extractTenantId(tenantIdHeader);
    try {
      return await this.service.confirmTrip(tenantId, id, actorIdHeader ?? 'system');
    } catch (err) {
      if (err instanceof TripNotFoundError) {
        throw new NotFoundException(err.message);
      }
      if (err instanceof TripConfirmationGuardError) {
        throw new ConflictException({
          code: err.code,
          message: err.message,
          reasons: err.reasons,
        });
      }
      if (err instanceof TripDomainError) {
        throw new ConflictException(err.message);
      }
      throw err;
    }
  }

  @Post(':id/dispatch')
  async dispatch(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-actor-id') actorIdHeader: string | undefined,
    @Param('id') id: string,
  ): Promise<TripResponseDto> {
    const tenantId = this.extractTenantId(tenantIdHeader);
    try {
      return await this.service.dispatchTrip(tenantId, id, actorIdHeader ?? 'system');
    } catch (err) {
      if (err instanceof TripNotFoundError) {
        throw new NotFoundException(err.message);
      }
      if (err instanceof TripDomainError) {
        throw new ConflictException(err.message);
      }
      throw err;
    }
  }

  @Post(':id/complete')
  async complete(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-actor-id') actorIdHeader: string | undefined,
    @Param('id') id: string,
  ): Promise<TripResponseDto> {
    const tenantId = this.extractTenantId(tenantIdHeader);
    try {
      return await this.service.completeTrip(tenantId, id, actorIdHeader ?? 'system');
    } catch (err) {
      if (err instanceof TripNotFoundError) {
        throw new NotFoundException(err.message);
      }
      if (err instanceof TripDomainError) {
        throw new ConflictException(err.message);
      }
      throw err;
    }
  }

  @Post(':id/cancel')
  async cancel(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-actor-id') actorIdHeader: string | undefined,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<TripResponseDto> {
    const tenantId = this.extractTenantId(tenantIdHeader);
    const parsed = cancelTripSchema.safeParse(body ?? {});
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues.map((i) => i.message).join(', '));
    }

    try {
      return await this.service.cancelTrip(
        tenantId,
        id,
        parsed.data.reason,
        actorIdHeader ?? 'system',
      );
    } catch (err) {
      if (err instanceof TripNotFoundError) {
        throw new NotFoundException(err.message);
      }
      if (err instanceof TripDomainError) {
        throw new ConflictException(err.message);
      }
      throw err;
    }
  }

  @Post(':id/terminate')
  async terminate(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-actor-id') actorIdHeader: string | undefined,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<TripResponseDto> {
    const tenantId = this.extractTenantId(tenantIdHeader);
    const parsed = terminateTripSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues.map((i) => i.message).join(', '));
    }

    try {
      return await this.service.terminateTrip(
        tenantId,
        id,
        parsed.data.reason,
        actorIdHeader ?? 'system',
      );
    } catch (err) {
      if (err instanceof TripNotFoundError) {
        throw new NotFoundException(err.message);
      }
      if (err instanceof TripDomainError) {
        throw new ConflictException(err.message);
      }
      throw err;
    }
  }

  @Get(':id/stops')
  async listStops(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-client-company-id') companyHeader: string | undefined,
    @Param('id') id: string,
  ): Promise<TripStopResponseDto[]> {
    const tenantId = this.extractTenantId(tenantIdHeader);
    const scopedCompanyId = this.extractScopedCompanyId(companyHeader);
    try {
      return await this.service.listStops(tenantId, id, scopedCompanyId);
    } catch (err) {
      if (err instanceof TripNotFoundError) {
        throw new NotFoundException(err.message);
      }
      throw err;
    }
  }

  @Post(':id/stops/:stopId/arrive')
  async arriveAtStop(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-actor-id') actorIdHeader: string | undefined,
    @Param('id') id: string,
    @Param('stopId') stopId: string,
  ): Promise<TripStopResponseDto> {
    const tenantId = this.extractTenantId(tenantIdHeader);
    try {
      return await this.service.arriveAtStop(tenantId, id, stopId, actorIdHeader ?? 'system');
    } catch (err) {
      if (err instanceof TripNotFoundError || err instanceof TripStopNotFoundError) {
        throw new NotFoundException(err.message);
      }
      if (err instanceof TripDomainError) {
        throw new ConflictException(err.message);
      }
      throw err;
    }
  }

  @Post(':id/stops/:stopId/complete')
  async completeStop(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-actor-id') actorIdHeader: string | undefined,
    @Param('id') id: string,
    @Param('stopId') stopId: string,
  ): Promise<TripStopResponseDto> {
    const tenantId = this.extractTenantId(tenantIdHeader);
    try {
      return await this.service.completeStop(tenantId, id, stopId, actorIdHeader ?? 'system');
    } catch (err) {
      if (err instanceof TripNotFoundError || err instanceof TripStopNotFoundError) {
        throw new NotFoundException(err.message);
      }
      if (err instanceof TripDomainError) {
        throw new ConflictException(err.message);
      }
      throw err;
    }
  }

  @Get(':id/capacity')
  async getCapacity(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-client-company-id') companyHeader: string | undefined,
    @Param('id') id: string,
  ): Promise<SegmentCapacityProjection[]> {
    const tenantId = this.extractTenantId(tenantIdHeader);
    const scopedCompanyId = this.extractScopedCompanyId(companyHeader);
    try {
      return await this.service.getSegmentCapacities(tenantId, id, scopedCompanyId);
    } catch (err) {
      if (err instanceof TripNotFoundError) {
        throw new NotFoundException(err.message);
      }
      throw err;
    }
  }

  @Get(':id/assignments')
  async listAssignments(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Param('id') id: string,
  ): Promise<{
    drivers: DriverAssignmentResponseDto[];
    vehicles: VehicleAssignmentResponseDto[];
  }> {
    const tenantId = this.extractTenantId(tenantIdHeader);
    try {
      return await this.service.listAssignmentHistory(tenantId, id);
    } catch (err) {
      if (err instanceof TripNotFoundError) {
        throw new NotFoundException(err.message);
      }
      throw err;
    }
  }
}
