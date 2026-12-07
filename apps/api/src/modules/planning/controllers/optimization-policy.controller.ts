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
  Query,
} from '@nestjs/common';
import { z } from 'zod';
import {
  OptimizationGovernanceService,
  OptimizationPolicyNotFoundError,
  type OptimizationPolicyResponseDto,
  type TravelTimeMatrixResponseDto,
} from '../application/optimization-governance.service';
import { OptimizationPolicyValidationError } from '../domain/optimization-policy.entity';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const createPolicySchema = z.object({
  policyName: z.string().trim().min(1).max(100).optional(),
  activate: z.boolean().optional(),
  weights: z
    .object({
      delay: z.number().nonnegative().optional(),
      distance: z.number().nonnegative().optional(),
      vehicle: z.number().nonnegative().optional(),
      deadhead: z.number().nonnegative().optional(),
      change: z.number().nonnegative().optional(),
      futureRisk: z.number().nonnegative().optional(),
      wait: z.number().nonnegative().optional(),
      occupancyGain: z.number().nonnegative().optional(),
    })
    .optional(),
  lexicographicPriorities: z
    .array(
      z.enum([
        'FEASIBILITY_SAFETY',
        'SERVICE_COMMITMENTS',
        'SEVERE_DELAY_MINIMIZATION',
        'OPERATIONAL_CONTINUITY',
        'FLEET_EFFICIENCY',
        'DISTANCE_COST_OPTIMIZATION',
      ]),
    )
    .min(1)
    .optional(),
  stabilityPenalties: z
    .object({
      PLANNED: z.number().nonnegative().optional(),
      CONFIRMED: z.number().nonnegative().optional(),
      DISPATCHED: z.number().nonnegative().optional(),
      IN_PROGRESS: z.number().nonnegative().optional(),
    })
    .optional(),
  defaultTimeBudgetMs: z.coerce.number().int().min(100).max(300_000).optional(),
  description: z.string().trim().max(500).optional(),
});

const computeMatrixSchema = z.object({
  points: z
    .array(
      z.object({
        pointId: z.string().trim().min(1).max(120),
        latitude: z.coerce.number().min(-90).max(90),
        longitude: z.coerce.number().min(-180).max(180),
      }),
    )
    .min(1)
    .max(100),
  ttlSeconds: z.coerce.number().int().positive().max(86_400).optional(),
  forceRefresh: z.boolean().optional(),
});

@Controller('optimization')
export class OptimizationPolicyController {
  constructor(private readonly service: OptimizationGovernanceService) {}

  private extractTenantId(tenantIdHeader?: string): string {
    if (!tenantIdHeader || !UUID_REGEX.test(tenantIdHeader)) {
      throw new BadRequestException('Valid x-tenant-id header is required');
    }
    return tenantIdHeader;
  }

  @Post('policies')
  @HttpCode(HttpStatus.CREATED)
  async createPolicy(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-actor-id') actorIdHeader: string | undefined,
    @Body() body: unknown,
  ): Promise<OptimizationPolicyResponseDto> {
    const tenantId = this.extractTenantId(tenantIdHeader);
    const parsed = createPolicySchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException({
        message: 'Invalid optimization policy payload',
        errors: parsed.error.flatten(),
      });
    }

    try {
      return await this.service.createPolicy(tenantId, parsed.data, actorIdHeader ?? 'system');
    } catch (err) {
      if (err instanceof OptimizationPolicyValidationError) {
        throw new BadRequestException({ code: err.code, message: err.message });
      }
      throw err;
    }
  }

  @Post('policies/:policyId/activate')
  @HttpCode(HttpStatus.OK)
  async activatePolicy(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-actor-id') actorIdHeader: string | undefined,
    @Param('policyId') policyId: string,
  ): Promise<OptimizationPolicyResponseDto> {
    const tenantId = this.extractTenantId(tenantIdHeader);
    try {
      return await this.service.activatePolicy(tenantId, policyId, actorIdHeader ?? 'system');
    } catch (err) {
      if (err instanceof OptimizationPolicyNotFoundError) {
        throw new NotFoundException(err.message);
      }
      throw err;
    }
  }

  @Get('policies')
  async listPolicies(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Query('policyName') policyName?: string,
  ): Promise<OptimizationPolicyResponseDto[]> {
    const tenantId = this.extractTenantId(tenantIdHeader);
    return this.service.listPolicies(tenantId, policyName);
  }

  @Get('policies/active')
  async getActivePolicy(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Query('policyName') policyName?: string,
  ): Promise<OptimizationPolicyResponseDto> {
    const tenantId = this.extractTenantId(tenantIdHeader);
    const active = await this.service.getActivePolicy(tenantId, policyName ?? 'DEFAULT');
    if (!active) {
      throw new NotFoundException(
        `No active optimization policy found for "${policyName ?? 'DEFAULT'}"`,
      );
    }
    return active;
  }

  @Post('travel-matrices')
  @HttpCode(HttpStatus.CREATED)
  async computeTravelTimeMatrix(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Body() body: unknown,
  ): Promise<TravelTimeMatrixResponseDto> {
    const tenantId = this.extractTenantId(tenantIdHeader);
    const parsed = computeMatrixSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException({
        message: 'Invalid travel-time matrix payload',
        errors: parsed.error.flatten(),
      });
    }
    return this.service.computeOrGetTravelTimeMatrix(tenantId, parsed.data);
  }
}
