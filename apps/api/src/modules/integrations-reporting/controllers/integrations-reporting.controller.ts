import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  UnauthorizedException,
} from '@nestjs/common';
import { z } from 'zod';
import {
  ExportScopeDeniedError,
  ReportingService,
} from '../application/reporting.service';
import {
  ApiKeyUnauthorizedError,
  PublicIntegrationsService,
} from '../application/public-integrations.service';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const refreshSchema = z.object({
  snapshotDate: z.string().regex(/^\d{4}-\d{2}-\d{2}/),
  clientCompanyId: z.string().uuid().optional(),
});

const scopedExportSchema = z.object({
  exportType: z.enum(['OPERATIONAL_TRIPS', 'FINANCIAL_INVOICES']),
  format: z.enum(['CSV', 'JSON', 'PDF_SUMMARY']),
  scopeClientCompanyId: z.string().uuid().optional(),
});

const createApiKeySchema = z.object({
  name: z.string().trim().min(1).max(100),
  scopes: z.array(z.string().trim().min(1)).min(1),
  expiresAt: z.string().datetime().optional(),
});

const createWebhookSubSchema = z.object({
  endpoint: z.string().url(),
  secretReference: z.string().trim().min(8).max(200),
  eventFilters: z.array(z.string().trim().min(1)).default(['*']),
  maxAttempts: z.coerce.number().int().min(1).max(20).optional(),
});

function extractTenantId(tenantIdHeader?: string): string {
  if (!tenantIdHeader || !UUID_REGEX.test(tenantIdHeader)) {
    throw new BadRequestException('Valid x-tenant-id header is required');
  }
  return tenantIdHeader;
}

@Controller('reporting')
export class ReportingController {
  constructor(private readonly reportingService: ReportingService) {}

  @Post('projections/refresh')
  @HttpCode(HttpStatus.OK)
  async refreshProjections(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Body() body: unknown,
  ) {
    const tenantId = extractTenantId(tenantIdHeader);
    const parsed = refreshSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException({ message: 'Invalid refresh payload', errors: parsed.error.flatten() });
    }
    return this.reportingService.refreshProjections(
      tenantId,
      parsed.data.snapshotDate,
      parsed.data.clientCompanyId,
    );
  }

  @Get('kpis')
  async getKpis(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Query('clientCompanyId') clientCompanyId?: string,
  ) {
    const tenantId = extractTenantId(tenantIdHeader);
    return this.reportingService.getKpiProjections(tenantId, clientCompanyId);
  }

  @Post('exports')
  @HttpCode(HttpStatus.CREATED)
  async createExport(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-actor-id') actorIdHeader: string | undefined,
    @Headers('x-client-company-id') actingClientCompanyId: string | undefined,
    @Body() body: unknown,
  ) {
    const tenantId = extractTenantId(tenantIdHeader);
    const parsed = scopedExportSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException({ message: 'Invalid export payload', errors: parsed.error.flatten() });
    }
    try {
      return await this.reportingService.createScopedExport(
        tenantId,
        parsed.data,
        actorIdHeader ?? 'system',
        actingClientCompanyId,
      );
    } catch (err) {
      if (err instanceof ExportScopeDeniedError) {
        throw new ForbiddenException({ code: err.code, message: err.message });
      }
      throw err;
    }
  }

  @Post('portability')
  @HttpCode(HttpStatus.CREATED)
  async exportTenantPortability(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-actor-id') actorIdHeader: string | undefined,
  ) {
    const tenantId = extractTenantId(tenantIdHeader);
    return this.reportingService.exportTenantPortabilityBundle(tenantId, actorIdHeader ?? 'system');
  }
}

@Controller('integrations')
export class WebhooksIntegrationsController {
  constructor(private readonly integrationsService: PublicIntegrationsService) {}

  @Post('api-keys')
  @HttpCode(HttpStatus.CREATED)
  async createApiKey(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-actor-id') actorIdHeader: string | undefined,
    @Body() body: unknown,
  ) {
    const tenantId = extractTenantId(tenantIdHeader);
    const parsed = createApiKeySchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException({ message: 'Invalid API key payload', errors: parsed.error.flatten() });
    }
    return this.integrationsService.createApiKey(tenantId, parsed.data, actorIdHeader ?? 'system');
  }

  @Post('api-keys/:apiKeyId/revoke')
  @HttpCode(HttpStatus.OK)
  async revokeApiKey(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-actor-id') actorIdHeader: string | undefined,
    @Param('apiKeyId') apiKeyId: string,
  ) {
    const tenantId = extractTenantId(tenantIdHeader);
    await this.integrationsService.revokeApiKey(tenantId, apiKeyId, actorIdHeader ?? 'system');
    return { revoked: true };
  }

  @Post('webhooks/subscriptions')
  @HttpCode(HttpStatus.CREATED)
  async createSubscription(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-actor-id') actorIdHeader: string | undefined,
    @Body() body: unknown,
  ) {
    const tenantId = extractTenantId(tenantIdHeader);
    const parsed = createWebhookSubSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException({ message: 'Invalid webhook subscription payload', errors: parsed.error.flatten() });
    }
    return this.integrationsService.createWebhookSubscription(
      tenantId,
      parsed.data,
      actorIdHeader ?? 'system',
    );
  }
}

@Controller('public/v1')
export class PublicApiV1Controller {
  constructor(
    private readonly integrationsService: PublicIntegrationsService,
    private readonly reportingService: ReportingService,
  ) {}

  @Get('kpis')
  async getPublicKpis(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Headers('x-api-key') apiKeyHeader: string | undefined,
    @Query('clientCompanyId') clientCompanyId?: string,
  ) {
    const tenantId = extractTenantId(tenantIdHeader);
    if (!apiKeyHeader) {
      throw new UnauthorizedException({ code: 'MISSING_API_KEY', message: 'x-api-key header is required' });
    }
    try {
      await this.integrationsService.authenticateApiKey(tenantId, apiKeyHeader, 'kpis:read');
      return await this.reportingService.getKpiProjections(tenantId, clientCompanyId);
    } catch (err) {
      if (err instanceof ApiKeyUnauthorizedError) {
        throw new UnauthorizedException({ code: err.code, message: err.message });
      }
      throw err;
    }
  }
}
