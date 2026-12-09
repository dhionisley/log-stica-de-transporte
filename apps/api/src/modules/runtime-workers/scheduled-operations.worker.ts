import { Inject, Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import type { Pool } from 'pg';
import { POSTGRES_POOL } from '../../common/database/database.module';
import { FleetLifecycleService } from '../fleet-operations/application/fleet-lifecycle.service';
import { ReportingService } from '../integrations-reporting/application/reporting.service';
import { OperationsCenterService } from '../operations-center/application/operations-center.service';
import { OutboxPublisherWorker } from './outbox-publisher.worker';

export interface ScheduledSweepSummary {
  executedAt: string;
  tenantsProcessed: number;
  results: Array<{
    tenantId: string;
    details: Record<string, unknown>;
  }>;
}

/**
 * Worker de rotinas agendadas de operação contínua:
 * - Varredura de vencimento documental da frota (`FleetLifecycleService.evaluateDocumentExpiry`);
 * - Refresh de projeções materializadas (`ReportingService.refreshProjections`);
 * - Expurgo LGPD de telemetria GPS (`OperationsCenterService.configureAndPurgePositions`).
 * Ativável em runtime por `SCHEDULED_WORKERS_ENABLED=true` ou acionável sob demanda via `RuntimeAdminController`.
 */
@Injectable()
export class ScheduledOperationsWorker implements OnModuleInit, OnModuleDestroy {
  private sweepTimer: ReturnType<typeof setInterval> | null = null;
  private running = false;

  constructor(
    @Inject(POSTGRES_POOL)
    private readonly pool: Pool,
    private readonly outboxWorker: OutboxPublisherWorker,
    private readonly fleetLifecycleService: FleetLifecycleService,
    private readonly reportingService: ReportingService,
    private readonly operationsCenterService: OperationsCenterService,
  ) {}

  onModuleInit(): void {
    if (process.env.SCHEDULED_WORKERS_ENABLED !== 'true') {
      return;
    }
    const intervalMs = Math.max(
      60_000,
      Number(process.env.SCHEDULED_SWEEP_INTERVAL_MS ?? 15 * 60_000),
    );
    this.sweepTimer = setInterval(() => {
      void this.runAllSweeps();
    }, intervalMs);
    this.sweepTimer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.sweepTimer) {
      clearInterval(this.sweepTimer);
      this.sweepTimer = null;
    }
  }

  private async listActiveTenantIds(): Promise<string[]> {
    const res = await this.pool.query<{ id: string }>(
      `SELECT id FROM platform.tenants WHERE status IN ('PROVISIONED', 'ACTIVE') ORDER BY created_at ASC`,
    );
    return res.rows.map((r) => r.id);
  }

  async runFleetComplianceSweep(
    tenantIds?: string[],
    now: Date = new Date(),
  ): Promise<ScheduledSweepSummary> {
    const targets = tenantIds ?? (await this.listActiveTenantIds());
    const results: ScheduledSweepSummary['results'] = [];

    for (const tenantId of targets) {
      const evaluation = await this.fleetLifecycleService.evaluateDocumentExpiry(tenantId, now);
      results.push({
        tenantId,
        details: {
          totalDocuments: evaluation.totalDocuments,
          expiredCount: evaluation.expiredCount,
          expiringCount: evaluation.expiringCount,
          blockedVehicles: evaluation.findings.filter((f) => f.vehicleBlocked).length,
        },
      });
    }

    return {
      executedAt: now.toISOString(),
      tenantsProcessed: targets.length,
      results,
    };
  }

  async runReportingRefreshSweep(
    tenantIds?: string[],
    now: Date = new Date(),
  ): Promise<ScheduledSweepSummary> {
    const targets = tenantIds ?? (await this.listActiveTenantIds());
    const snapshotDate = now.toISOString().slice(0, 10);
    const results: ScheduledSweepSummary['results'] = [];

    for (const tenantId of targets) {
      const refreshed = await this.reportingService.refreshProjections(tenantId, snapshotDate);
      results.push({
        tenantId,
        details: {
          kpiDate: refreshed.operational.kpiDate,
          tripsCompleted: refreshed.operational.tripsCompleted,
          billedAmount: refreshed.financial.billedAmount,
        },
      });
    }

    return {
      executedAt: now.toISOString(),
      tenantsProcessed: targets.length,
      results,
    };
  }

  async runTrackingRetentionSweep(
    tenantIds?: string[],
    defaultRetentionDays = 90,
    now: Date = new Date(),
  ): Promise<ScheduledSweepSummary> {
    const targets = tenantIds ?? (await this.listActiveTenantIds());
    const results: ScheduledSweepSummary['results'] = [];

    for (const tenantId of targets) {
      const purged = await this.operationsCenterService.configureAndPurgePositions(
        tenantId,
        defaultRetentionDays,
        'system',
        now,
      );
      results.push({
        tenantId,
        details: {
          retentionDays: purged.retentionDays,
          purgedCount: purged.purgedCount,
          cutoffDate: purged.cutoffDate,
        },
      });
    }

    return {
      executedAt: now.toISOString(),
      tenantsProcessed: targets.length,
      results,
    };
  }

  async runOutboxDrainSweep(tenantIds?: string[], limitPerTenant = 50): Promise<ScheduledSweepSummary> {
    const targets = tenantIds ?? (await this.listActiveTenantIds());
    const results: ScheduledSweepSummary['results'] = [];

    for (const tenantId of targets) {
      const batch = await this.outboxWorker.processPendingForTenant(tenantId, limitPerTenant);
      results.push({
        tenantId,
        details: {
          claimedCount: batch.claimedCount,
          publishedCount: batch.publishedCount,
          realtimeBroadcastCount: batch.realtimeBroadcastCount,
          webhookDeliveriesAttempted: batch.webhookDeliveriesAttempted,
          notificationsDispatched: batch.notificationsDispatched,
        },
      });
    }

    return {
      executedAt: new Date().toISOString(),
      tenantsProcessed: targets.length,
      results,
    };
  }

  async runAllSweeps(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const tenantIds = await this.listActiveTenantIds();
      await this.runOutboxDrainSweep(tenantIds);
      await this.runFleetComplianceSweep(tenantIds);
      await this.runReportingRefreshSweep(tenantIds);
    } catch {
      // Falhas transitórias de sweep não derrubam o servidor da API
    } finally {
      this.running = false;
    }
  }
}
