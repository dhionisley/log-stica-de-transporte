import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Headers,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  Post,
  UnauthorizedException,
} from '@nestjs/common';
import { z } from 'zod';
import {
  FiscalAndPaymentsService,
  InvalidWebhookSignatureError,
} from '../application/fiscal-and-payments.service';
import { BillingResourceNotFoundError } from '../application/billing-cycle.service';
import { BillingDomainError } from '../domain/billing.types';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const createChargeSchema = z.object({
  method: z.enum(['PIX', 'BOLETO']),
  amount: z
    .string()
    .regex(/^\d+(\.\d{1,4})?$/)
    .optional(),
  expiresAt: z.string().datetime().optional(),
});

const webhookSchema = z.object({
  providerEventId: z.string().trim().min(1).max(160),
  eventType: z.enum(['PAYMENT_RECEIVED', 'PAYMENT_CONFIRMED']),
  providerTransactionId: z.string().trim().min(1).max(160),
  providerChargeId: z.string().trim().min(1).max(160).optional(),
  amount: z.string().regex(/^\d+(\.\d{1,4})?$/),
  currencyCode: z.string().trim().length(3).optional(),
  receivedAt: z.string().datetime().optional(),
});

const manualReconcileSchema = z.object({
  chargeId: z.string().uuid(),
  allocatedAmount: z.string().regex(/^\d+(\.\d{1,4})?$/),
  reason: z.string().trim().min(1).max(500),
});

@Controller('billing')
export class FiscalPaymentsController {
  constructor(private readonly service: FiscalAndPaymentsService) {}

  private extractTenantId(tenantIdHeader?: string): string {
    if (!tenantIdHeader || !UUID_REGEX.test(tenantIdHeader)) {
      throw new BadRequestException('Valid x-tenant-id header is required');
    }
    return tenantIdHeader;
  }

  private mapError(err: unknown): never {
    if (err instanceof InvalidWebhookSignatureError) {
      throw new UnauthorizedException({ code: err.code, message: err.message });
    }
    if (err instanceof BillingResourceNotFoundError) {
      throw new NotFoundException(err.message);
    }
    if (err instanceof BillingDomainError) {
      if (err.code === 'ALLOCATION_EXCEEDS_PAYMENT_AMOUNT') {
        throw new ConflictException({ code: err.code, message: err.message });
      }
      throw new BadRequestException({ code: err.code, message: err.message });
    }
    throw err;
  }

  @Post('invoices/:invoiceId/fiscal-documents')
  @HttpCode(HttpStatus.CREATED)
  async issueFiscalDocument(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-actor-id') actorIdHeader: string | undefined,
    @Param('invoiceId') invoiceId: string,
  ) {
    const tenantId = this.extractTenantId(tenantIdHeader);
    try {
      return await this.service.issueFiscalDocument(
        tenantId,
        invoiceId,
        actorIdHeader ?? 'system',
      );
    } catch (err) {
      this.mapError(err);
    }
  }

  @Post('invoices/:invoiceId/charges')
  @HttpCode(HttpStatus.CREATED)
  async createCharge(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-actor-id') actorIdHeader: string | undefined,
    @Param('invoiceId') invoiceId: string,
    @Body() body: unknown,
  ) {
    const tenantId = this.extractTenantId(tenantIdHeader);
    const parsed = createChargeSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException({
        message: 'Invalid charge payload',
        errors: parsed.error.flatten(),
      });
    }
    try {
      return await this.service.createCharge(
        tenantId,
        invoiceId,
        parsed.data,
        actorIdHeader ?? 'system',
      );
    } catch (err) {
      this.mapError(err);
    }
  }

  @Post('payments/webhooks')
  @HttpCode(HttpStatus.OK)
  async receivePaymentWebhook(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-provider-signature') signatureHeader: string | undefined,
    @Body() body: unknown,
  ) {
    const tenantId = this.extractTenantId(tenantIdHeader);
    const parsed = webhookSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException({
        message: 'Invalid payment webhook payload',
        errors: parsed.error.flatten(),
      });
    }
    const rawBody = JSON.stringify(body);
    try {
      return await this.service.receivePaymentWebhook(
        tenantId,
        rawBody,
        signatureHeader ?? '',
        parsed.data,
      );
    } catch (err) {
      this.mapError(err);
    }
  }

  @Post('payments/:paymentId/reconcile-manual')
  @HttpCode(HttpStatus.OK)
  async manualReconcile(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-actor-id') actorIdHeader: string | undefined,
    @Param('paymentId') paymentId: string,
    @Body() body: unknown,
  ) {
    const tenantId = this.extractTenantId(tenantIdHeader);
    const parsed = manualReconcileSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException({
        message: 'Invalid manual reconciliation payload',
        errors: parsed.error.flatten(),
      });
    }
    try {
      return await this.service.manualReconcile(
        tenantId,
        paymentId,
        parsed.data,
        actorIdHeader ?? 'system',
      );
    } catch (err) {
      this.mapError(err);
    }
  }
}
