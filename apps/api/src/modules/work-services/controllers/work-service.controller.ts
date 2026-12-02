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
  WorkServiceManagementService,
  WorkServiceConflictError,
  WorkServiceNotFoundError,
  WorkServiceOfferExpiredError,
  WorkServiceReferenceNotFoundError,
  WithdrawalRequestNotFoundError,
  type WorkServiceResponseDto,
  type ServiceAcceptanceResponseDto,
  type WithdrawalRequestResponseDto,
} from '../application/work-service-management.service';
import { WorkServiceDomainError } from '../domain/work-service.types';

const createWorkServiceSchema = z.object({
  clientCompanyId: z.string().uuid(),
  employeeId: z.string().uuid(),
  locationId: z.string().uuid(),
  startsAt: z.string().datetime(),
  endsAt: z.string().datetime(),
  acceptanceDeadline: z.string().datetime(),
  overrideConflicts: z.boolean().optional(),
  overrideReason: z.string().trim().min(1).optional(),
});

const acceptWorkServiceSchema = z.object({
  reason: z.string().trim().optional(),
  source: z.enum(['MOBILE_APP', 'WEB', 'ADMIN_OVERRIDE']).optional(),
});

const refuseWorkServiceSchema = z.object({
  reason: z.string().trim().min(1),
  source: z.enum(['MOBILE_APP', 'WEB', 'ADMIN_OVERRIDE']).optional(),
});

const requestWithdrawalSchema = z.object({
  reason: z.string().trim().min(1),
});

const reviewWithdrawalSchema = z.object({
  decision: z.enum(['APPROVE', 'REJECT']),
  reviewReason: z.string().trim().optional(),
});

const listWorkServicesFilterSchema = z.object({
  clientCompanyId: z.string().uuid().optional(),
  employeeId: z.string().uuid().optional(),
  locationId: z.string().uuid().optional(),
  status: z
    .enum(['OFFERED', 'ACCEPTED', 'REFUSED', 'EXPIRED', 'CANCELLED', 'COMPLETED'])
    .optional(),
  fromDate: z.string().datetime().optional(),
  toDate: z.string().datetime().optional(),
  limit: z.coerce.number().int().positive().max(100).optional(),
  offset: z.coerce.number().int().nonnegative().optional(),
});

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Controller('work-services')
export class WorkServiceController {
  constructor(private readonly service: WorkServiceManagementService) {}

  private extractTenantId(tenantIdHeader?: string): string {
    if (!tenantIdHeader || !UUID_REGEX.test(tenantIdHeader)) {
      throw new BadRequestException('Valid x-tenant-id header is required');
    }
    return tenantIdHeader;
  }

  private extractScopedCompanyId(companyHeader?: string): string | undefined {
    if (!companyHeader) {
      return undefined;
    }
    if (!UUID_REGEX.test(companyHeader)) {
      throw new BadRequestException('x-client-company-id must be a valid UUID');
    }
    return companyHeader;
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  async create(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-client-company-id') companyHeader: string | undefined,
    @Headers('x-actor-id') actorIdHeader: string | undefined,
    @Body() body: unknown,
  ): Promise<WorkServiceResponseDto> {
    const tenantId = this.extractTenantId(tenantIdHeader);
    const scopedCompanyId = this.extractScopedCompanyId(companyHeader);

    const parsed = createWorkServiceSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues.map((i) => i.message).join(', '));
    }

    try {
      return await this.service.create(
        tenantId,
        parsed.data,
        actorIdHeader ?? 'system',
        scopedCompanyId,
      );
    } catch (err) {
      if (err instanceof WorkServiceConflictError) {
        throw new ConflictException({
          message: err.message,
          conflicts: err.conflicts,
        });
      }
      if (err instanceof WorkServiceReferenceNotFoundError) {
        throw new NotFoundException(err.message);
      }
      if (err instanceof WorkServiceDomainError) {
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
  ): Promise<{ items: WorkServiceResponseDto[]; total: number }> {
    const tenantId = this.extractTenantId(tenantIdHeader);
    const scopedCompanyId = this.extractScopedCompanyId(companyHeader);

    const parsed = listWorkServicesFilterSchema.safeParse(query);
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
  ): Promise<WorkServiceResponseDto> {
    const tenantId = this.extractTenantId(tenantIdHeader);
    const scopedCompanyId = this.extractScopedCompanyId(companyHeader);

    try {
      return await this.service.findById(tenantId, id, scopedCompanyId);
    } catch (err) {
      if (err instanceof WorkServiceNotFoundError) {
        throw new NotFoundException(err.message);
      }
      throw err;
    }
  }

  @Post(':id/accept')
  async accept(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-actor-id') actorIdHeader: string | undefined,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<{ service: WorkServiceResponseDto; acceptance: ServiceAcceptanceResponseDto }> {
    const tenantId = this.extractTenantId(tenantIdHeader);
    const parsed = acceptWorkServiceSchema.safeParse(body ?? {});
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues.map((i) => i.message).join(', '));
    }

    try {
      return await this.service.accept(tenantId, id, parsed.data, actorIdHeader ?? 'system');
    } catch (err) {
      if (err instanceof WorkServiceNotFoundError) {
        throw new NotFoundException(err.message);
      }
      if (err instanceof WorkServiceOfferExpiredError || err instanceof WorkServiceConflictError) {
        throw new ConflictException(err.message);
      }
      if (err instanceof WorkServiceDomainError) {
        throw new BadRequestException(err.message);
      }
      throw err;
    }
  }

  @Post(':id/refuse')
  async refuse(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-actor-id') actorIdHeader: string | undefined,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<{ service: WorkServiceResponseDto; acceptance: ServiceAcceptanceResponseDto }> {
    const tenantId = this.extractTenantId(tenantIdHeader);
    const parsed = refuseWorkServiceSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues.map((i) => i.message).join(', '));
    }

    try {
      return await this.service.refuse(tenantId, id, parsed.data, actorIdHeader ?? 'system');
    } catch (err) {
      if (err instanceof WorkServiceNotFoundError) {
        throw new NotFoundException(err.message);
      }
      if (err instanceof WorkServiceOfferExpiredError) {
        throw new ConflictException(err.message);
      }
      if (err instanceof WorkServiceDomainError) {
        throw new BadRequestException(err.message);
      }
      throw err;
    }
  }

  @Get(':id/acceptances')
  async listAcceptances(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-client-company-id') companyHeader: string | undefined,
    @Param('id') id: string,
  ): Promise<ServiceAcceptanceResponseDto[]> {
    const tenantId = this.extractTenantId(tenantIdHeader);
    const scopedCompanyId = this.extractScopedCompanyId(companyHeader);

    try {
      return await this.service.listAcceptances(tenantId, id, scopedCompanyId);
    } catch (err) {
      if (err instanceof WorkServiceNotFoundError) {
        throw new NotFoundException(err.message);
      }
      throw err;
    }
  }

  @Post(':id/withdrawals')
  @HttpCode(HttpStatus.CREATED)
  async requestWithdrawal(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-actor-id') actorIdHeader: string | undefined,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<WithdrawalRequestResponseDto> {
    const tenantId = this.extractTenantId(tenantIdHeader);
    const parsed = requestWithdrawalSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues.map((i) => i.message).join(', '));
    }

    try {
      return await this.service.requestWithdrawal(
        tenantId,
        id,
        parsed.data,
        actorIdHeader ?? 'system',
      );
    } catch (err) {
      if (err instanceof WorkServiceNotFoundError) {
        throw new NotFoundException(err.message);
      }
      if (err instanceof WorkServiceDomainError) {
        throw new BadRequestException(err.message);
      }
      throw err;
    }
  }

  @Get(':id/withdrawals')
  async listWithdrawals(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-client-company-id') companyHeader: string | undefined,
    @Param('id') id: string,
  ): Promise<WithdrawalRequestResponseDto[]> {
    const tenantId = this.extractTenantId(tenantIdHeader);
    const scopedCompanyId = this.extractScopedCompanyId(companyHeader);

    try {
      return await this.service.listWithdrawals(tenantId, id, scopedCompanyId);
    } catch (err) {
      if (err instanceof WorkServiceNotFoundError) {
        throw new NotFoundException(err.message);
      }
      throw err;
    }
  }

  @Post('withdrawals/:withdrawalId/review')
  async reviewWithdrawal(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-client-company-id') companyHeader: string | undefined,
    @Headers('x-actor-id') actorIdHeader: string | undefined,
    @Param('withdrawalId') withdrawalId: string,
    @Body() body: unknown,
  ): Promise<{ withdrawal: WithdrawalRequestResponseDto; service: WorkServiceResponseDto }> {
    const tenantId = this.extractTenantId(tenantIdHeader);
    const scopedCompanyId = this.extractScopedCompanyId(companyHeader);

    const parsed = reviewWithdrawalSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues.map((i) => i.message).join(', '));
    }

    try {
      return await this.service.reviewWithdrawal(
        tenantId,
        withdrawalId,
        parsed.data,
        actorIdHeader ?? 'system',
        scopedCompanyId,
      );
    } catch (err) {
      if (
        err instanceof WithdrawalRequestNotFoundError ||
        err instanceof WorkServiceNotFoundError
      ) {
        throw new NotFoundException(err.message);
      }
      if (err instanceof WorkServiceDomainError) {
        throw new BadRequestException(err.message);
      }
      throw err;
    }
  }
}
