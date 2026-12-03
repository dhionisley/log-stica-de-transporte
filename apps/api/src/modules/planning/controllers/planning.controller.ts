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
  PlanningManagementService,
  PlanningTripNotFoundError,
  RecommendationApplicationFailedError,
  RecommendationNotFoundError,
  type RecommendationResponseDto,
  type RoutePlanResponseDto,
  type TripTimelineEntryDto,
} from '../application/planning-management.service';
import type { RecommendationApplicationRecord } from '../domain/optimization-recommendation.entity';
import {
  PlanningDomainError,
  StaleRecommendationError,
} from '../domain/planning.types';

const coordinateSchema = z.object({
  latitude: z.coerce.number().min(-90).max(90),
  longitude: z.coerce.number().min(-180).max(180),
});

const createRoutePlanSchema = z.object({
  provider: z.string().trim().min(1).max(100).optional(),
  providerRouteRef: z.string().trim().max(255).optional(),
  distanceMeters: z.coerce.number().int().nonnegative().optional(),
  durationSeconds: z.coerce.number().int().nonnegative().optional(),
  geometry: z.array(coordinateSchema).min(2).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

const recommendResourcesSchema = z.object({
  validForMinutes: z.coerce.number().int().positive().max(1440).optional(),
  maxAlternatives: z.coerce.number().int().positive().max(10).optional(),
});

const approveRecommendationSchema = z.object({
  reviewReason: z.string().trim().optional(),
});

const rejectRecommendationSchema = z.object({
  reason: z.string().trim().min(1),
});

const listRecommendationsFilterSchema = z.object({
  tripId: z.string().uuid().optional(),
  status: z
    .enum([
      'GENERATED',
      'UNDER_REVIEW',
      'APPROVED',
      'REJECTED',
      'EXPIRED',
      'STALE',
      'APPLIED',
      'FAILED_APPLICATION',
    ])
    .optional(),
  limit: z.coerce.number().int().positive().max(100).optional(),
  offset: z.coerce.number().int().nonnegative().optional(),
});

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Controller('planning')
export class PlanningController {
  constructor(private readonly service: PlanningManagementService) {}

  private extractTenantId(tenantIdHeader?: string): string {
    if (!tenantIdHeader || !UUID_REGEX.test(tenantIdHeader)) {
      throw new BadRequestException('Valid x-tenant-id header is required');
    }
    return tenantIdHeader;
  }

  @Post('trips/:tripId/route-plans')
  @HttpCode(HttpStatus.CREATED)
  async createRoutePlan(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-actor-id') actorIdHeader: string | undefined,
    @Param('tripId') tripId: string,
    @Body() body: unknown,
  ): Promise<RoutePlanResponseDto> {
    const tenantId = this.extractTenantId(tenantIdHeader);
    const parsed = createRoutePlanSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues.map((i) => i.message).join(', '));
    }

    try {
      return await this.service.createRoutePlan(
        tenantId,
        tripId,
        parsed.data,
        actorIdHeader ?? 'system',
      );
    } catch (err) {
      if (err instanceof PlanningTripNotFoundError) {
        throw new NotFoundException(err.message);
      }
      if (err instanceof PlanningDomainError) {
        throw new BadRequestException(err.message);
      }
      throw err;
    }
  }

  @Get('trips/:tripId/route-plans')
  async listRoutePlans(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Param('tripId') tripId: string,
  ): Promise<RoutePlanResponseDto[]> {
    const tenantId = this.extractTenantId(tenantIdHeader);
    try {
      return await this.service.listRoutePlans(tenantId, tripId);
    } catch (err) {
      if (err instanceof PlanningTripNotFoundError) {
        throw new NotFoundException(err.message);
      }
      throw err;
    }
  }

  @Get('trips/:tripId/timeline')
  async getTripTimeline(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Param('tripId') tripId: string,
  ): Promise<TripTimelineEntryDto[]> {
    const tenantId = this.extractTenantId(tenantIdHeader);
    try {
      return await this.service.getTripTimeline(tenantId, tripId);
    } catch (err) {
      if (err instanceof PlanningTripNotFoundError) {
        throw new NotFoundException(err.message);
      }
      throw err;
    }
  }

  @Post('trips/:tripId/recommend-resources')
  @HttpCode(HttpStatus.CREATED)
  async recommendResources(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-actor-id') actorIdHeader: string | undefined,
    @Param('tripId') tripId: string,
    @Body() body: unknown,
  ) {
    const tenantId = this.extractTenantId(tenantIdHeader);
    const parsed = recommendResourcesSchema.safeParse(body ?? {});
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues.map((i) => i.message).join(', '));
    }

    try {
      return await this.service.recommendResourcesForTrip(
        tenantId,
        tripId,
        parsed.data,
        actorIdHeader ?? 'system',
      );
    } catch (err) {
      if (err instanceof PlanningTripNotFoundError) {
        throw new NotFoundException(err.message);
      }
      throw err;
    }
  }

  @Get('recommendations')
  async listRecommendations(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Query() query: unknown,
  ): Promise<{ items: RecommendationResponseDto[]; total: number }> {
    const tenantId = this.extractTenantId(tenantIdHeader);
    const parsed = listRecommendationsFilterSchema.safeParse(query);
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues.map((i) => i.message).join(', '));
    }
    return await this.service.listRecommendations(tenantId, parsed.data);
  }

  @Get('recommendations/:id')
  async findRecommendation(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Param('id') id: string,
  ): Promise<RecommendationResponseDto> {
    const tenantId = this.extractTenantId(tenantIdHeader);
    try {
      return await this.service.findRecommendationById(tenantId, id);
    } catch (err) {
      if (err instanceof RecommendationNotFoundError) {
        throw new NotFoundException(err.message);
      }
      throw err;
    }
  }

  @Post('recommendations/:id/review')
  async startReview(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-actor-id') actorIdHeader: string | undefined,
    @Param('id') id: string,
  ): Promise<RecommendationResponseDto> {
    const tenantId = this.extractTenantId(tenantIdHeader);
    try {
      return await this.service.startReview(tenantId, id, actorIdHeader ?? 'system');
    } catch (err) {
      if (err instanceof RecommendationNotFoundError) {
        throw new NotFoundException(err.message);
      }
      if (err instanceof PlanningDomainError) {
        throw new ConflictException(err.message);
      }
      throw err;
    }
  }

  @Post('recommendations/:id/approve')
  async approve(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-actor-id') actorIdHeader: string | undefined,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<{
    recommendation: RecommendationResponseDto;
    application: RecommendationApplicationRecord;
  }> {
    const tenantId = this.extractTenantId(tenantIdHeader);
    const parsed = approveRecommendationSchema.safeParse(body ?? {});
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues.map((i) => i.message).join(', '));
    }

    try {
      return await this.service.approveAndApplyRecommendation(
        tenantId,
        id,
        parsed.data,
        actorIdHeader ?? 'system',
      );
    } catch (err) {
      if (err instanceof RecommendationNotFoundError) {
        throw new NotFoundException(err.message);
      }
      if (
        err instanceof StaleRecommendationError ||
        err instanceof RecommendationApplicationFailedError
      ) {
        throw new ConflictException({
          code: err.code,
          message: err.message,
        });
      }
      if (err instanceof PlanningDomainError) {
        throw new ConflictException(err.message);
      }
      throw err;
    }
  }

  @Post('recommendations/:id/reject')
  async reject(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-actor-id') actorIdHeader: string | undefined,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<RecommendationResponseDto> {
    const tenantId = this.extractTenantId(tenantIdHeader);
    const parsed = rejectRecommendationSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues.map((i) => i.message).join(', '));
    }

    try {
      return await this.service.rejectRecommendation(
        tenantId,
        id,
        parsed.data,
        actorIdHeader ?? 'system',
      );
    } catch (err) {
      if (err instanceof RecommendationNotFoundError) {
        throw new NotFoundException(err.message);
      }
      if (err instanceof PlanningDomainError) {
        throw new BadRequestException(err.message);
      }
      throw err;
    }
  }
}
