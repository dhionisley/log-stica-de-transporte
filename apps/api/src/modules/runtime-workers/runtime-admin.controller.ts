import {
  BadRequestException,
  Body,
  Controller,
  Headers,
  HttpCode,
  HttpStatus,
  Post,
} from '@nestjs/common';
import { z } from 'zod';
import { ScheduledOperationsWorker } from './scheduled-operations.worker';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const purgeSchema = z.object({
  retentionDays: z.coerce.number().int().min(1).max(3650).default(90),
});

const outboxSchema = z.object({
  limit: z.coerce.number().int().min(1).max(500).default(50),
});

/**
 * Endpoints administrativos internos para acionamento sob demanda ou por agendador externo
 * (Cloud Scheduler / Kubernetes CronJob) das rotinas de background por tenant.
 */
@Controller('runtime/workers')
export class RuntimeAdminController {
  constructor(private readonly worker: ScheduledOperationsWorker) {}

  private extractTenantId(tenantIdHeader?: string): string {
    if (!tenantIdHeader || !UUID_REGEX.test(tenantIdHeader)) {
      throw new BadRequestException('Valid x-tenant-id header is required');
    }
    return tenantIdHeader;
  }

  @Post('outbox-drain')
  @HttpCode(HttpStatus.OK)
  async drainOutbox(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Body() body: unknown,
  ) {
    const tenantId = this.extractTenantId(tenantIdHeader);
    const parsed = outboxSchema.safeParse(body ?? {});
    if (!parsed.success) {
      throw new BadRequestException({ message: 'Invalid outbox drain payload', errors: parsed.error.flatten() });
    }
    return this.worker.runOutboxDrainSweep([tenantId], parsed.data.limit);
  }

  @Post('compliance-sweep')
  @HttpCode(HttpStatus.OK)
  async complianceSweep(@Headers('x-tenant-id') tenantIdHeader: string | undefined) {
    const tenantId = this.extractTenantId(tenantIdHeader);
    return this.worker.runFleetComplianceSweep([tenantId]);
  }

  @Post('reporting-refresh')
  @HttpCode(HttpStatus.OK)
  async reportingRefresh(@Headers('x-tenant-id') tenantIdHeader: string | undefined) {
    const tenantId = this.extractTenantId(tenantIdHeader);
    return this.worker.runReportingRefreshSweep([tenantId]);
  }

  @Post('tracking-purge')
  @HttpCode(HttpStatus.OK)
  async trackingPurge(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Body() body: unknown,
  ) {
    const tenantId = this.extractTenantId(tenantIdHeader);
    const parsed = purgeSchema.safeParse(body ?? {});
    if (!parsed.success) {
      throw new BadRequestException({ message: 'Invalid retention payload', errors: parsed.error.flatten() });
    }
    return this.worker.runTrackingRetentionSweep([tenantId], parsed.data.retentionDays);
  }
}
