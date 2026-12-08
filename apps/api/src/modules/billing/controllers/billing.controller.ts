import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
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
  BillingClientAccessDeniedError,
  BillingCycleService,
  BillingResourceNotFoundError,
} from '../application/billing-cycle.service';
import { ContractNotFoundError } from '../application/contract-management.service';
import { BillingDomainError } from '../domain/billing.types';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const openCycleSchema = z.object({
  contractId: z.string().uuid(),
  periodStart: z.string().datetime(),
  periodEnd: z.string().datetime(),
});

const openDisputeSchema = z.object({
  reason: z.string().trim().min(1).max(1000),
});

const resolveDisputeSchema = z.object({
  decision: z.enum(['ACCEPTED', 'REJECTED']),
  resolution: z.string().trim().min(1).max(1000),
  excludeItem: z.boolean().optional(),
  creditAdjustmentAmount: z
    .string()
    .regex(/^\d+(\.\d{1,4})?$/)
    .optional(),
});

const createInvoiceSchema = z.object({
  dueAt: z.string().datetime().optional(),
  invoiceNumber: z.string().trim().max(80).optional(),
  issueImmediately: z.boolean().optional(),
});

@Controller('billing')
export class BillingController {
  constructor(private readonly service: BillingCycleService) {}

  private extractTenantId(tenantIdHeader?: string): string {
    if (!tenantIdHeader || !UUID_REGEX.test(tenantIdHeader)) {
      throw new BadRequestException('Valid x-tenant-id header is required');
    }
    return tenantIdHeader;
  }

  private mapError(err: unknown): never {
    if (err instanceof BillingClientAccessDeniedError) {
      throw new ForbiddenException({ code: err.code, message: err.message });
    }
    if (err instanceof ContractNotFoundError || err instanceof BillingResourceNotFoundError) {
      throw new NotFoundException(err.message);
    }
    if (err instanceof BillingDomainError) {
      if (
        err.code === 'NO_BILLABLE_ITEMS_FOR_INVOICE' ||
        err.code === 'DISPUTE_ALREADY_RESOLVED' ||
        err.code === 'BILLING_CYCLE_CLOSED'
      ) {
        throw new ConflictException({ code: err.code, message: err.message });
      }
      throw new BadRequestException({ code: err.code, message: err.message });
    }
    throw err;
  }

  @Post('cycles')
  @HttpCode(HttpStatus.CREATED)
  async openCycle(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-actor-id') actorIdHeader: string | undefined,
    @Body() body: unknown,
  ) {
    const tenantId = this.extractTenantId(tenantIdHeader);
    const parsed = openCycleSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException({
        message: 'Invalid billing cycle payload',
        errors: parsed.error.flatten(),
      });
    }
    try {
      const res = await this.service.openCycle(tenantId, parsed.data, actorIdHeader ?? 'system');
      return {
        created: res.created,
        cycle: {
          id: res.cycle.id,
          contractId: res.cycle.contractId,
          clientCompanyId: res.cycle.clientCompanyId,
          periodStart: res.cycle.periodStart.toISOString(),
          periodEnd: res.cycle.periodEnd.toISOString(),
          status: res.cycle.status,
        },
      };
    } catch (err) {
      this.mapError(err);
    }
  }

  @Post('cycles/:cycleId/calculate')
  @HttpCode(HttpStatus.OK)
  async calculatePreInvoice(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-actor-id') actorIdHeader: string | undefined,
    @Param('cycleId') cycleId: string,
  ) {
    const tenantId = this.extractTenantId(tenantIdHeader);
    try {
      return await this.service.calculatePreInvoice(tenantId, cycleId, actorIdHeader ?? 'system');
    } catch (err) {
      this.mapError(err);
    }
  }

  @Get('pre-invoices/:preInvoiceId')
  async getPreInvoice(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-client-company-id') clientCompanyIdHeader: string | undefined,
    @Param('preInvoiceId') preInvoiceId: string,
  ) {
    const tenantId = this.extractTenantId(tenantIdHeader);
    try {
      return await this.service.getPreInvoiceDetails(
        tenantId,
        preInvoiceId,
        clientCompanyIdHeader,
      );
    } catch (err) {
      this.mapError(err);
    }
  }

  @Post('pre-invoices/:preInvoiceId/approve')
  @HttpCode(HttpStatus.OK)
  async approvePreInvoice(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-actor-id') actorIdHeader: string | undefined,
    @Headers('x-client-company-id') clientCompanyIdHeader: string | undefined,
    @Param('preInvoiceId') preInvoiceId: string,
  ) {
    const tenantId = this.extractTenantId(tenantIdHeader);
    try {
      return await this.service.approvePreInvoice(
        tenantId,
        preInvoiceId,
        actorIdHeader ?? 'system',
        clientCompanyIdHeader,
      );
    } catch (err) {
      this.mapError(err);
    }
  }

  @Post('items/:billingItemId/disputes')
  @HttpCode(HttpStatus.CREATED)
  async openDispute(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-actor-id') actorIdHeader: string | undefined,
    @Headers('x-client-company-id') clientCompanyIdHeader: string | undefined,
    @Param('billingItemId') billingItemId: string,
    @Body() body: unknown,
  ) {
    const tenantId = this.extractTenantId(tenantIdHeader);
    const parsed = openDisputeSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException({
        message: 'Invalid dispute payload',
        errors: parsed.error.flatten(),
      });
    }
    try {
      return await this.service.openDispute(
        tenantId,
        billingItemId,
        { reason: parsed.data.reason, actingClientCompanyId: clientCompanyIdHeader },
        actorIdHeader ?? 'system',
      );
    } catch (err) {
      this.mapError(err);
    }
  }

  @Post('disputes/:disputeId/resolve')
  @HttpCode(HttpStatus.OK)
  async resolveDispute(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-actor-id') actorIdHeader: string | undefined,
    @Param('disputeId') disputeId: string,
    @Body() body: unknown,
  ) {
    const tenantId = this.extractTenantId(tenantIdHeader);
    const parsed = resolveDisputeSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException({
        message: 'Invalid dispute resolution payload',
        errors: parsed.error.flatten(),
      });
    }
    try {
      return await this.service.resolveDispute(
        tenantId,
        disputeId,
        parsed.data,
        actorIdHeader ?? 'system',
      );
    } catch (err) {
      this.mapError(err);
    }
  }

  @Post('pre-invoices/:preInvoiceId/invoices')
  @HttpCode(HttpStatus.CREATED)
  async createInvoice(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-actor-id') actorIdHeader: string | undefined,
    @Param('preInvoiceId') preInvoiceId: string,
    @Body() body: unknown,
  ) {
    const tenantId = this.extractTenantId(tenantIdHeader);
    const parsed = createInvoiceSchema.safeParse(body ?? {});
    if (!parsed.success) {
      throw new BadRequestException({
        message: 'Invalid invoice payload',
        errors: parsed.error.flatten(),
      });
    }
    try {
      return await this.service.createInvoiceFromPreInvoice(
        tenantId,
        preInvoiceId,
        parsed.data,
        actorIdHeader ?? 'system',
      );
    } catch (err) {
      this.mapError(err);
    }
  }
}
