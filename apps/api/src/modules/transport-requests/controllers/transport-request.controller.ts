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
  ParseIntPipe,
  Post,
  Query,
} from '@nestjs/common';
import { z } from 'zod';
import {
  TransportRequestManagementService,
  TransportRequestNotFoundError,
  TransportRequestReferenceNotFoundError,
  TransportRequestVersionNotFoundError,
  type RequestVersionChangeResponseDto,
  type TransportRequestResponseDto,
  type TransportRequestVersionResponseDto,
} from '../application/transport-request-management.service';
import {
  StaleTransportRequestVersionError,
  TransportRequestDomainError,
} from '../domain/transport-request.types';

const passengerSchema = z.object({
  employeeId: z.string().uuid(),
  pickupLocationId: z.string().uuid().optional(),
  destinationLocationId: z.string().uuid().optional(),
  specialRequirements: z.record(z.string(), z.unknown()).optional(),
});

const createTransportRequestSchema = z.object({
  clientCompanyId: z.string().uuid(),
  requestedPickupAt: z.string().datetime(),
  requestedArrivalAt: z.string().datetime().optional(),
  pickupLocationId: z.string().uuid().optional(),
  destinationLocationId: z.string().uuid().optional(),
  passengers: z.array(passengerSchema).min(1),
});

const reviseTransportRequestSchema = z.object({
  requestedPickupAt: z.string().datetime(),
  requestedArrivalAt: z.string().datetime().optional(),
  pickupLocationId: z.string().uuid().optional(),
  destinationLocationId: z.string().uuid().optional(),
  passengers: z.array(passengerSchema).min(1),
  changeSummary: z.string().trim().max(500).optional(),
});

const confirmTransportRequestSchema = z.object({
  expectedVersionNo: z.coerce.number().int().positive(),
});

const rejectTransportRequestSchema = z.object({
  expectedVersionNo: z.coerce.number().int().positive(),
  reason: z.string().trim().min(1),
});

const cancelTransportRequestSchema = z.object({
  reason: z.string().trim().optional(),
});

const listTransportRequestsFilterSchema = z.object({
  clientCompanyId: z.string().uuid().optional(),
  status: z
    .enum(['DRAFT', 'SUBMITTED', 'CONFIRMED', 'REJECTED', 'CANCELLED'])
    .optional(),
  limit: z.coerce.number().int().positive().max(100).optional(),
  offset: z.coerce.number().int().nonnegative().optional(),
});

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Controller('transport-requests')
export class TransportRequestController {
  constructor(private readonly service: TransportRequestManagementService) {}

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
  ): Promise<TransportRequestResponseDto> {
    const tenantId = this.extractTenantId(tenantIdHeader);
    const scopedCompanyId = this.extractScopedCompanyId(companyHeader);

    const parsed = createTransportRequestSchema.safeParse(body);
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
      if (err instanceof TransportRequestReferenceNotFoundError) {
        throw new NotFoundException(err.message);
      }
      if (err instanceof TransportRequestDomainError) {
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
  ): Promise<{ items: TransportRequestResponseDto[]; total: number }> {
    const tenantId = this.extractTenantId(tenantIdHeader);
    const scopedCompanyId = this.extractScopedCompanyId(companyHeader);

    const parsed = listTransportRequestsFilterSchema.safeParse(query);
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues.map((i) => i.message).join(', '));
    }

    return await this.service.list(tenantId, parsed.data, scopedCompanyId);
  }

  @Get(':id')
  async findById(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-client-company-id') companyHeader: string | undefined,
    @Param('id') id: string,
  ): Promise<TransportRequestResponseDto> {
    const tenantId = this.extractTenantId(tenantIdHeader);
    const scopedCompanyId = this.extractScopedCompanyId(companyHeader);

    try {
      return await this.service.findById(tenantId, id, scopedCompanyId);
    } catch (err) {
      if (err instanceof TransportRequestNotFoundError) {
        throw new NotFoundException(err.message);
      }
      throw err;
    }
  }

  @Post(':id/revisions')
  @HttpCode(HttpStatus.CREATED)
  async revise(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-client-company-id') companyHeader: string | undefined,
    @Headers('x-actor-id') actorIdHeader: string | undefined,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<TransportRequestResponseDto> {
    const tenantId = this.extractTenantId(tenantIdHeader);
    const scopedCompanyId = this.extractScopedCompanyId(companyHeader);

    const parsed = reviseTransportRequestSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues.map((i) => i.message).join(', '));
    }

    try {
      return await this.service.revise(
        tenantId,
        id,
        parsed.data,
        actorIdHeader ?? 'system',
        scopedCompanyId,
      );
    } catch (err) {
      if (
        err instanceof TransportRequestNotFoundError ||
        err instanceof TransportRequestReferenceNotFoundError ||
        err instanceof TransportRequestVersionNotFoundError
      ) {
        throw new NotFoundException(err.message);
      }
      if (err instanceof TransportRequestDomainError) {
        throw new ConflictException(err.message);
      }
      throw err;
    }
  }

  @Post(':id/submit')
  async submit(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-client-company-id') companyHeader: string | undefined,
    @Headers('x-actor-id') actorIdHeader: string | undefined,
    @Param('id') id: string,
  ): Promise<TransportRequestResponseDto> {
    const tenantId = this.extractTenantId(tenantIdHeader);
    const scopedCompanyId = this.extractScopedCompanyId(companyHeader);

    try {
      return await this.service.submit(tenantId, id, actorIdHeader ?? 'system', scopedCompanyId);
    } catch (err) {
      if (err instanceof TransportRequestNotFoundError) {
        throw new NotFoundException(err.message);
      }
      if (err instanceof TransportRequestDomainError) {
        throw new ConflictException(err.message);
      }
      throw err;
    }
  }

  @Post(':id/confirm')
  async confirm(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-client-company-id') companyHeader: string | undefined,
    @Headers('x-actor-id') actorIdHeader: string | undefined,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<TransportRequestResponseDto> {
    const tenantId = this.extractTenantId(tenantIdHeader);
    const scopedCompanyId = this.extractScopedCompanyId(companyHeader);

    const parsed = confirmTransportRequestSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues.map((i) => i.message).join(', '));
    }

    try {
      return await this.service.confirm(
        tenantId,
        id,
        parsed.data,
        actorIdHeader ?? 'system',
        scopedCompanyId,
      );
    } catch (err) {
      if (err instanceof TransportRequestNotFoundError) {
        throw new NotFoundException(err.message);
      }
      if (err instanceof StaleTransportRequestVersionError) {
        throw new ConflictException({
          code: err.code,
          message: err.message,
          expectedVersionNo: err.expectedVersionNo,
          currentVersionNo: err.currentVersionNo,
        });
      }
      if (err instanceof TransportRequestDomainError) {
        throw new ConflictException(err.message);
      }
      throw err;
    }
  }

  @Post(':id/reject')
  async reject(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-client-company-id') companyHeader: string | undefined,
    @Headers('x-actor-id') actorIdHeader: string | undefined,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<TransportRequestResponseDto> {
    const tenantId = this.extractTenantId(tenantIdHeader);
    const scopedCompanyId = this.extractScopedCompanyId(companyHeader);

    const parsed = rejectTransportRequestSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues.map((i) => i.message).join(', '));
    }

    try {
      return await this.service.reject(
        tenantId,
        id,
        parsed.data,
        actorIdHeader ?? 'system',
        scopedCompanyId,
      );
    } catch (err) {
      if (err instanceof TransportRequestNotFoundError) {
        throw new NotFoundException(err.message);
      }
      if (err instanceof StaleTransportRequestVersionError) {
        throw new ConflictException({
          code: err.code,
          message: err.message,
          expectedVersionNo: err.expectedVersionNo,
          currentVersionNo: err.currentVersionNo,
        });
      }
      if (err instanceof TransportRequestDomainError) {
        throw new BadRequestException(err.message);
      }
      throw err;
    }
  }

  @Post(':id/cancel')
  async cancel(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-client-company-id') companyHeader: string | undefined,
    @Headers('x-actor-id') actorIdHeader: string | undefined,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<TransportRequestResponseDto> {
    const tenantId = this.extractTenantId(tenantIdHeader);
    const scopedCompanyId = this.extractScopedCompanyId(companyHeader);

    const parsed = cancelTransportRequestSchema.safeParse(body ?? {});
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues.map((i) => i.message).join(', '));
    }

    try {
      return await this.service.cancel(
        tenantId,
        id,
        parsed.data,
        actorIdHeader ?? 'system',
        scopedCompanyId,
      );
    } catch (err) {
      if (err instanceof TransportRequestNotFoundError) {
        throw new NotFoundException(err.message);
      }
      if (err instanceof TransportRequestDomainError) {
        throw new ConflictException(err.message);
      }
      throw err;
    }
  }

  @Get(':id/versions')
  async listVersions(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-client-company-id') companyHeader: string | undefined,
    @Param('id') id: string,
  ): Promise<TransportRequestVersionResponseDto[]> {
    const tenantId = this.extractTenantId(tenantIdHeader);
    const scopedCompanyId = this.extractScopedCompanyId(companyHeader);

    try {
      return await this.service.listVersions(tenantId, id, scopedCompanyId);
    } catch (err) {
      if (err instanceof TransportRequestNotFoundError) {
        throw new NotFoundException(err.message);
      }
      throw err;
    }
  }

  @Get(':id/versions/:versionNo/diff')
  async getVersionDiff(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-client-company-id') companyHeader: string | undefined,
    @Param('id') id: string,
    @Param('versionNo', ParseIntPipe) versionNo: number,
  ): Promise<{
    requestId: string;
    versionNo: number;
    changes: RequestVersionChangeResponseDto[];
  }> {
    const tenantId = this.extractTenantId(tenantIdHeader);
    const scopedCompanyId = this.extractScopedCompanyId(companyHeader);

    try {
      return await this.service.getVersionDiff(tenantId, id, versionNo, scopedCompanyId);
    } catch (err) {
      if (
        err instanceof TransportRequestNotFoundError ||
        err instanceof TransportRequestVersionNotFoundError
      ) {
        throw new NotFoundException(err.message);
      }
      throw err;
    }
  }
}
