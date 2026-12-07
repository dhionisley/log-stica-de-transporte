import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  Post,
} from '@nestjs/common';
import { z } from 'zod';
import {
  OptimizationEngineService,
  OptimizationRunNotFoundError,
  type OptimizationRunResponseDto,
  type ReproduceRunResponseDto,
} from '../application/optimization-engine.service';
import { PlanningTripNotFoundError } from '../application/planning-management.service';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const runOptimizationSchema = z.object({
  tripId: z.string().uuid(),
  mode: z.enum(['BATCH', 'INCREMENTAL', 'REPLANNING', 'CONTINGENCY']),
  policyName: z.string().trim().min(1).max(100).optional(),
  seed: z.coerce.number().int().optional(),
  maxRuntimeMs: z.coerce.number().int().min(100).max(300_000).optional(),
  maxAlternatives: z.coerce.number().int().min(1).max(10).optional(),
  validForMinutes: z.coerce.number().int().min(1).max(1440).optional(),
  brokenVehicleId: z.string().uuid().optional(),
});

@Controller('optimization/runs')
export class OptimizationRunController {
  constructor(private readonly service: OptimizationEngineService) {}

  private extractTenantId(tenantIdHeader?: string): string {
    if (!tenantIdHeader || !UUID_REGEX.test(tenantIdHeader)) {
      throw new BadRequestException('Valid x-tenant-id header is required');
    }
    return tenantIdHeader;
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  async runOptimization(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-actor-id') actorIdHeader: string | undefined,
    @Body() body: unknown,
  ): Promise<OptimizationRunResponseDto> {
    const tenantId = this.extractTenantId(tenantIdHeader);
    const parsed = runOptimizationSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException({
        message: 'Invalid optimization run payload',
        errors: parsed.error.flatten(),
      });
    }

    try {
      return await this.service.runOptimization(tenantId, parsed.data, actorIdHeader ?? 'system');
    } catch (err) {
      if (err instanceof PlanningTripNotFoundError) {
        throw new NotFoundException(err.message);
      }
      throw err;
    }
  }

  @Get(':runId')
  async getRun(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Param('runId') runId: string,
  ): Promise<{
    id: string;
    planningSnapshotId: string;
    mode: string;
    status: string;
    policyVersion: number;
    seed: number;
    algorithmName: string;
    algorithmVersion: string;
    infeasibilityReasons: string[];
    dataQuality: unknown;
    summary: Record<string, unknown>;
    createdAt: string;
  }> {
    const tenantId = this.extractTenantId(tenantIdHeader);
    try {
      const run = await this.service.getRunById(tenantId, runId);
      return {
        id: run.id,
        planningSnapshotId: run.planningSnapshotId,
        mode: run.mode,
        status: run.status,
        policyVersion: run.policyVersion,
        seed: run.seed,
        algorithmName: run.algorithmName,
        algorithmVersion: run.algorithmVersion,
        infeasibilityReasons: run.infeasibilityReasons,
        dataQuality: run.dataQuality,
        summary: run.summary,
        createdAt: run.createdAt.toISOString(),
      };
    } catch (err) {
      if (err instanceof OptimizationRunNotFoundError) {
        throw new NotFoundException(err.message);
      }
      throw err;
    }
  }

  @Post(':runId/reproduce')
  @HttpCode(HttpStatus.OK)
  async reproduceRun(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Param('runId') runId: string,
  ): Promise<ReproduceRunResponseDto> {
    const tenantId = this.extractTenantId(tenantIdHeader);
    try {
      return await this.service.reproduceRun(tenantId, runId);
    } catch (err) {
      if (err instanceof OptimizationRunNotFoundError) {
        throw new NotFoundException(err.message);
      }
      throw err;
    }
  }
}
