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
import { ContingencyService } from '../application/contingency.service';
import { SafetyDomainError } from '../domain/safety.types';

const CreateBreakdownSchema = z.object({
  tripId: z.string().uuid(),
  occurrenceId: z.string().uuid().optional(),
  brokenVehicleId: z.string().uuid().optional(),
});

@Controller('contingencies')
export class ContingencyController {
  constructor(private readonly contingencyService: ContingencyService) {}

  private requireTenant(tenantId?: string): string {
    if (!tenantId) {
      throw new BadRequestException({ code: 'TENANT_HEADER_REQUIRED', message: 'Missing x-tenant-id header' });
    }
    return tenantId;
  }

  private handleError(err: unknown): never {
    if (err instanceof SafetyDomainError) {
      if (err.code === 'CONTINGENCY_NOT_FOUND' || err.code === 'TRIP_NOT_FOUND') {
        throw new NotFoundException({ code: err.code, message: err.message });
      }
      throw new UnprocessableEntityException({ code: err.code, message: err.message });
    }
    throw err;
  }

  @Post('breakdown')
  async createBreakdown(
    @Headers('x-tenant-id') tenantId: string,
    @Headers('x-actor-id') actorId: string | undefined,
    @Body() body: unknown,
  ) {
    const parsed = CreateBreakdownSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException({ code: 'VALIDATION_ERROR', issues: parsed.error.issues });
    }
    try {
      return await this.contingencyService.createBreakdownContingency(
        this.requireTenant(tenantId),
        parsed.data,
        actorId,
      );
    } catch (err) {
      this.handleError(err);
    }
  }

  @Get(':id')
  async getPlan(@Headers('x-tenant-id') tenantId: string, @Param('id') id: string) {
    try {
      return await this.contingencyService.getPlan(this.requireTenant(tenantId), id);
    } catch (err) {
      this.handleError(err);
    }
  }

  @Post(':id/approve')
  async approvePlan(
    @Headers('x-tenant-id') tenantId: string,
    @Headers('x-actor-id') actorId: string | undefined,
    @Param('id') id: string,
  ) {
    try {
      return await this.contingencyService.approvePlan(
        this.requireTenant(tenantId),
        id,
        actorId,
      );
    } catch (err) {
      this.handleError(err);
    }
  }

  @Post(':id/execute')
  async executePlan(
    @Headers('x-tenant-id') tenantId: string,
    @Headers('x-actor-id') actorId: string | undefined,
    @Param('id') id: string,
  ) {
    try {
      return await this.contingencyService.executePlan(
        this.requireTenant(tenantId),
        id,
        actorId,
      );
    } catch (err) {
      this.handleError(err);
    }
  }
}
