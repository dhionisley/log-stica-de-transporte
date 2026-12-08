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
  ContractManagementService,
  ContractNotFoundError,
  ContractVersionNotFoundError,
  type ContractResponseDto,
  type ContractVersionResponseDto,
} from '../application/contract-management.service';
import { BillingDomainError, type BillingRuleParametersDsl } from '../domain/billing.types';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const createContractSchema = z.object({
  clientCompanyId: z.string().uuid(),
  contractNumber: z.string().trim().max(80).optional(),
  title: z.string().trim().min(1).max(200),
});

const createVersionSchema = z.object({
  validFrom: z.string().datetime(),
  validTo: z.string().datetime().optional(),
  billingCycleType: z.enum(['WEEKLY', 'BIWEEKLY', 'MONTHLY', 'CUSTOM']).optional(),
  currencyCode: z.string().trim().length(3).optional(),
  roundingMode: z.enum(['HALF_UP', 'HALF_EVEN', 'UP', 'DOWN']).optional(),
  rules: z
    .array(
      z.object({
        ruleCode: z.string().trim().min(1).max(80),
        ruleType: z.enum([
          'PER_PASSENGER',
          'PER_TRIP',
          'PER_KM',
          'PER_VEHICLE_DAY',
          'PER_TIME',
          'FIXED',
          'COMPOSITE',
        ]),
        priority: z.coerce.number().int().min(1).optional(),
        parameters: z.record(z.string(), z.unknown()),
      }),
    )
    .min(1),
});

const simulateFactSchema = z.object({
  sourceType: z.enum(['TRIP', 'VEHICLE_DAY', 'FIXED_PERIOD']).default('TRIP'),
  sourceId: z.string().uuid(),
  occurredAt: z.string().datetime(),
  clientCompanyId: z.string().uuid(),
  vehicleCategory: z.string().trim().optional(),
  transportedPassengers: z.coerce.number().int().nonnegative(),
  plannedDistanceKm: z.string().regex(/^\d+(\.\d{1,4})?$/),
  actualDistanceKm: z
    .string()
    .regex(/^\d+(\.\d{1,4})?$/)
    .optional(),
  durationMinutes: z.coerce.number().int().nonnegative(),
  vehicleDays: z.coerce.number().int().positive().optional(),
});

@Controller('contracts')
export class ContractController {
  constructor(private readonly service: ContractManagementService) {}

  private extractTenantId(tenantIdHeader?: string): string {
    if (!tenantIdHeader || !UUID_REGEX.test(tenantIdHeader)) {
      throw new BadRequestException('Valid x-tenant-id header is required');
    }
    return tenantIdHeader;
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  async createContract(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-actor-id') actorIdHeader: string | undefined,
    @Body() body: unknown,
  ): Promise<ContractResponseDto> {
    const tenantId = this.extractTenantId(tenantIdHeader);
    const parsed = createContractSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException({
        message: 'Invalid contract payload',
        errors: parsed.error.flatten(),
      });
    }
    try {
      return await this.service.createContract(tenantId, parsed.data, actorIdHeader ?? 'system');
    } catch (err) {
      if (err instanceof BillingDomainError) {
        throw new BadRequestException({ code: err.code, message: err.message });
      }
      throw err;
    }
  }

  @Get()
  async listContracts(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Query('clientCompanyId') clientCompanyId?: string,
    @Query('status') status?: string,
  ): Promise<ContractResponseDto[]> {
    const tenantId = this.extractTenantId(tenantIdHeader);
    return this.service.listContracts(tenantId, { clientCompanyId, status });
  }

  @Post(':contractId/versions')
  @HttpCode(HttpStatus.CREATED)
  async createVersion(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-actor-id') actorIdHeader: string | undefined,
    @Param('contractId') contractId: string,
    @Body() body: unknown,
  ): Promise<ContractVersionResponseDto> {
    const tenantId = this.extractTenantId(tenantIdHeader);
    const parsed = createVersionSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException({
        message: 'Invalid contract version payload',
        errors: parsed.error.flatten(),
      });
    }

    try {
      return await this.service.createContractVersion(
        tenantId,
        contractId,
        {
          ...parsed.data,
          rules: parsed.data.rules.map((r) => ({
            ...r,
            parameters: r.parameters as BillingRuleParametersDsl,
          })),
        },
        actorIdHeader ?? 'system',
      );
    } catch (err) {
      if (err instanceof ContractNotFoundError) {
        throw new NotFoundException(err.message);
      }
      if (err instanceof BillingDomainError) {
        throw new BadRequestException({ code: err.code, message: err.message });
      }
      throw err;
    }
  }

  @Post(':contractId/versions/:versionId/activate')
  @HttpCode(HttpStatus.OK)
  async activateVersion(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-actor-id') actorIdHeader: string | undefined,
    @Param('contractId') contractId: string,
    @Param('versionId') versionId: string,
  ): Promise<ContractVersionResponseDto> {
    const tenantId = this.extractTenantId(tenantIdHeader);
    try {
      return await this.service.activateContractVersion(
        tenantId,
        contractId,
        versionId,
        actorIdHeader ?? 'system',
      );
    } catch (err) {
      if (err instanceof ContractNotFoundError || err instanceof ContractVersionNotFoundError) {
        throw new NotFoundException(err.message);
      }
      if (err instanceof BillingDomainError) {
        if (err.code === 'AMBIGUOUS_BILLING_RULES' || err.code === 'CONTRACT_VERSION_IMMUTABLE') {
          throw new ConflictException({ code: err.code, message: err.message });
        }
        throw new BadRequestException({ code: err.code, message: err.message });
      }
      throw err;
    }
  }

  @Get(':contractId/effective')
  async getEffectiveVersion(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Param('contractId') contractId: string,
    @Query('at') at?: string,
  ): Promise<ContractVersionResponseDto> {
    const tenantId = this.extractTenantId(tenantIdHeader);
    const atDate = at ? new Date(at) : new Date();
    if (Number.isNaN(atDate.getTime())) {
      throw new BadRequestException('Invalid "at" ISO timestamp');
    }
    const effective = await this.service.resolveEffectiveVersion(tenantId, contractId, atDate);
    if (!effective) {
      throw new NotFoundException(`No effective contract version found at ${atDate.toISOString()}`);
    }
    return effective;
  }

  @Post(':contractId/simulate')
  @HttpCode(HttpStatus.OK)
  async simulateFact(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Param('contractId') contractId: string,
    @Body() body: unknown,
  ) {
    const tenantId = this.extractTenantId(tenantIdHeader);
    const parsed = simulateFactSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException({
        message: 'Invalid simulation payload',
        errors: parsed.error.flatten(),
      });
    }
    try {
      return await this.service.simulateBillingFact(tenantId, contractId, {
        ...parsed.data,
        occurredAt: new Date(parsed.data.occurredAt),
      });
    } catch (err) {
      if (err instanceof BillingDomainError) {
        throw new BadRequestException({ code: err.code, message: err.message });
      }
      throw err;
    }
  }
}
