import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { POSTGRES_POOL } from '../../../common/database/database.module';
import { PostgresOutboxRepository } from '../../outbox/infrastructure/postgres-outbox.repository';
import { BillingDomainError } from '../domain/billing.types';
import { BillingRuleEvaluator } from '../domain/billing-rule-evaluator.service';
import { MoneyDecimal } from '../domain/money-decimal.vo';
import {
  BillingCycle,
  computePreInvoiceTotals,
  type BillingDisputeRecord,
  type BillingItemRecord,
  type FinancialAdjustmentRecord,
  type InvoiceItemRecord,
  type InvoiceRecord,
  type PreInvoiceRecord,
} from '../domain/billing-cycle.entity';
import {
  CONTRACT_REPOSITORY_TOKEN,
  type IContractRepository,
} from '../domain/contract.repository';
import {
  BILLING_REPOSITORY_TOKEN,
  type IBillingRepository,
} from '../domain/billing.repository';
import { ContractNotFoundError } from './contract-management.service';

export interface OpenBillingCycleDto {
  contractId: string;
  periodStart: Date | string;
  periodEnd: Date | string;
}

export interface OpenDisputeDto {
  reason: string;
  actingClientCompanyId?: string;
}

export interface ResolveDisputeDto {
  decision: 'ACCEPTED' | 'REJECTED';
  resolution: string;
  excludeItem?: boolean;
  creditAdjustmentAmount?: string; // valor positivo a creditar (será salvo negativo como crédito)
}

export interface CreateInvoiceFromPreInvoiceDto {
  dueAt?: Date | string;
  invoiceNumber?: string;
  issueImmediately?: boolean;
}

export class BillingResourceNotFoundError extends Error {
  constructor(resource: string, id: string) {
    super(`${resource} not found: ${id}`);
    this.name = 'BillingResourceNotFoundError';
  }
}

export class BillingClientAccessDeniedError extends Error {
  public readonly code = 'BILLING_CLIENT_ACCESS_DENIED';

  constructor(message = 'Client company is not authorized to access this billing resource') {
    super(message);
    this.name = 'BillingClientAccessDeniedError';
  }
}

function toUuidOrNull(val?: string | null): string | null {
  if (!val) return null;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val)
    ? val
    : null;
}

@Injectable()
export class BillingCycleService {
  constructor(
    @Inject(POSTGRES_POOL)
    private readonly pool: Pool,
    @Inject(CONTRACT_REPOSITORY_TOKEN)
    private readonly contractRepository: IContractRepository,
    @Inject(BILLING_REPOSITORY_TOKEN)
    private readonly billingRepository: IBillingRepository,
    private readonly outboxRepository: PostgresOutboxRepository,
  ) {}

  private async withTenantTransaction<T>(
    tenantId: string,
    operation: (client: PoolClient) => Promise<T>,
  ): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId]);
      const result = await operation(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  /**
   * Abre (ou retorna idempotentemente) um ciclo de faturamento para contrato + período.
   */
  async openCycle(
    tenantId: string,
    dto: OpenBillingCycleDto,
    actorId = 'system',
  ): Promise<{ cycle: BillingCycle; created: boolean }> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const contract = await this.contractRepository.findContractById(dto.contractId, client);
      if (!contract) {
        throw new ContractNotFoundError(dto.contractId);
      }

      const periodStart = new Date(dto.periodStart);
      const periodEnd = new Date(dto.periodEnd);

      const existing = await this.billingRepository.findCycleByContractAndPeriod(
        contract.id,
        periodStart,
        periodEnd,
        client,
      );
      if (existing) {
        return { cycle: existing, created: false };
      }

      const now = new Date();
      const cycle = BillingCycle.create({
        tenantId,
        clientCompanyId: contract.clientCompanyId,
        contractId: contract.id,
        periodStart,
        periodEnd,
        createdBy: toUuidOrNull(actorId) ?? undefined,
        now,
      });
      await this.billingRepository.saveCycle(cycle, client);

      await this.outboxRepository.append(client, {
        eventId: randomUUID(),
        tenantId,
        aggregateType: 'BillingCycle',
        aggregateId: cycle.id,
        aggregateVersion: cycle.version,
        schemaVersion: 1,
        occurredAt: now,
        eventType: 'BillingCycleOpened',
        payload: {
          billingCycleId: cycle.id,
          contractId: cycle.contractId,
          clientCompanyId: cycle.clientCompanyId,
          periodStart: cycle.periodStart.toISOString(),
          periodEnd: cycle.periodEnd.toISOString(),
        },
      });

      return { cycle, created: true };
    });
  }

  /**
   * Calcula a pré-fatura de forma 100% idempotente sobre fatos operacionais reais (Trip COMPLETED).
   * Retries nunca duplicam BillingItems nem modificam fatos operacionais.
   */
  async calculatePreInvoice(
    tenantId: string,
    cycleId: string,
    actorId = 'system',
    now: Date = new Date(),
  ): Promise<{
    cycleStatus: string;
    preInvoice: PreInvoiceRecord;
    items: BillingItemRecord[];
    newlyCreatedItemsCount: number;
  }> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const cycle = await this.billingRepository.findCycleById(cycleId, client);
      if (!cycle) {
        throw new BillingResourceNotFoundError('BillingCycle', cycleId);
      }
      if (cycle.status === 'CLOSED') {
        throw new BillingDomainError('BILLING_CYCLE_CLOSED', 'Billing cycle is already closed');
      }

      const facts = await this.billingRepository.loadBillableTripFacts(
        cycle.clientCompanyId,
        cycle.periodStart,
        cycle.periodEnd,
        client,
      );

      let preInvoice = await this.billingRepository.findPreInvoiceByCycleId(cycle.id, client);
      if (!preInvoice) {
        preInvoice = {
          id: randomUUID(),
          tenantId,
          billingCycleId: cycle.id,
          status: 'REVIEW',
          subtotal: '0.0000',
          adjustments: '0.0000',
          total: '0.0000',
          currencyCode: 'BRL',
          calculationCutoffAt: now,
          generatedAt: now,
          version: 1,
          createdAt: now,
          updatedAt: now,
        };
        await this.billingRepository.savePreInvoice(preInvoice, client);
      }

      let newlyCreatedItemsCount = 0;
      let resolvedCurrency = preInvoice.currencyCode;

      for (const fact of facts) {
        const version = await this.contractRepository.findEffectiveVersion(
          cycle.contractId,
          fact.occurredAt,
          client,
        );
        if (!version) {
          throw new BillingDomainError(
            'NO_EFFECTIVE_CONTRACT_VERSION',
            `No effective contract version for contract ${cycle.contractId} at ${fact.occurredAt.toISOString()}`,
          );
        }
        resolvedCurrency = version.currencyCode;

        const drafts = BillingRuleEvaluator.evaluateFact(version, fact);
        for (const draft of drafts) {
          const candidate: BillingItemRecord = {
            id: randomUUID(),
            tenantId,
            preInvoiceId: preInvoice.id,
            sourceType: draft.sourceType,
            sourceId: draft.sourceId,
            contractVersionId: draft.contractVersionId,
            billingRuleId: draft.billingRuleId,
            description: draft.description,
            quantity: draft.quantity,
            unit: draft.unit,
            unitPrice: draft.unitPrice,
            amount: draft.amount,
            currencyCode: draft.currencyCode,
            calculationSnapshot: draft.calculationSnapshot as unknown as Record<string, unknown>,
            status: 'CALCULATED',
            createdAt: now,
            updatedAt: now,
          };

          const upsertRes = await this.billingRepository.upsertBillingItemIdempotent(
            candidate,
            client,
          );
          if (upsertRes.inserted) {
            newlyCreatedItemsCount++;
          }
        }
      }

      const allItems = await this.billingRepository.listBillingItems(preInvoice.id, client);
      const adjustments = await this.billingRepository.listAdjustmentsForPreInvoice(
        preInvoice.id,
        client,
      );
      const totals = computePreInvoiceTotals(allItems, adjustments);

      preInvoice = {
        ...preInvoice,
        currencyCode: resolvedCurrency,
        subtotal: totals.subtotal,
        adjustments: totals.adjustments,
        total: totals.total,
        updatedAt: now,
      };
      await this.billingRepository.savePreInvoice(preInvoice, client);

      if (cycle.status === 'OPEN' || cycle.status === 'CALCULATING') {
        cycle.markReview(now);
        await this.billingRepository.saveCycle(cycle, client);
      }

      await this.outboxRepository.append(client, {
        eventId: randomUUID(),
        tenantId,
        aggregateType: 'PreInvoice',
        aggregateId: preInvoice.id,
        aggregateVersion: preInvoice.version,
        schemaVersion: 1,
        occurredAt: now,
        eventType: 'PreInvoiceCalculated',
        payload: {
          preInvoiceId: preInvoice.id,
          billingCycleId: cycle.id,
          itemsCount: allItems.length,
          newlyCreatedItemsCount,
          total: preInvoice.total,
          currencyCode: preInvoice.currencyCode,
        },
      });

      await client.query(
        `INSERT INTO audit.audit_records (
           tenant_id, actor_type, actor_id, action, resource_type, resource_id, after_state
         ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
        [
          tenantId,
          'USER',
          toUuidOrNull(actorId),
          'PRE_INVOICE_CALCULATED',
          'PreInvoice',
          preInvoice.id,
          JSON.stringify({
            billingCycleId: cycle.id,
            itemsCount: allItems.length,
            newlyCreatedItemsCount,
            subtotal: preInvoice.subtotal,
            total: preInvoice.total,
          }),
        ],
      );

      return {
        cycleStatus: cycle.status,
        preInvoice,
        items: allItems,
        newlyCreatedItemsCount,
      };
    });
  }

  async getPreInvoiceDetails(
    tenantId: string,
    preInvoiceId: string,
    actingClientCompanyId?: string,
  ): Promise<{
    preInvoice: PreInvoiceRecord;
    cycleStatus: string;
    items: BillingItemRecord[];
    adjustments: FinancialAdjustmentRecord[];
    invoices: InvoiceRecord[];
  }> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const preInvoice = await this.billingRepository.findPreInvoiceById(preInvoiceId, client);
      if (!preInvoice) {
        throw new BillingResourceNotFoundError('PreInvoice', preInvoiceId);
      }
      const cycle = await this.billingRepository.findCycleById(preInvoice.billingCycleId, client);
      if (!cycle) {
        throw new BillingResourceNotFoundError('BillingCycle', preInvoice.billingCycleId);
      }
      if (actingClientCompanyId && cycle.clientCompanyId !== actingClientCompanyId) {
        throw new BillingClientAccessDeniedError();
      }

      const [items, adjustments, invoices] = await Promise.all([
        this.billingRepository.listBillingItems(preInvoice.id, client),
        this.billingRepository.listAdjustmentsForPreInvoice(preInvoice.id, client),
        this.billingRepository.listInvoicesForPreInvoice(preInvoice.id, client),
      ]);

      return {
        preInvoice,
        cycleStatus: cycle.status,
        items,
        adjustments,
        invoices,
      };
    });
  }

  /**
   * Cliente ou Admin aprova itens não contestados da pré-fatura.
   */
  async approvePreInvoice(
    tenantId: string,
    preInvoiceId: string,
    actorId = 'system',
    actingClientCompanyId?: string,
  ): Promise<PreInvoiceRecord> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const preInvoice = await this.billingRepository.findPreInvoiceById(preInvoiceId, client);
      if (!preInvoice) {
        throw new BillingResourceNotFoundError('PreInvoice', preInvoiceId);
      }
      const cycle = await this.billingRepository.findCycleById(preInvoice.billingCycleId, client);
      if (!cycle) {
        throw new BillingResourceNotFoundError('BillingCycle', preInvoice.billingCycleId);
      }
      if (actingClientCompanyId && cycle.clientCompanyId !== actingClientCompanyId) {
        throw new BillingClientAccessDeniedError();
      }

      const now = new Date();
      const items = await this.billingRepository.listBillingItems(preInvoice.id, client);
      let hasDisputed = false;
      for (const item of items) {
        if (item.status === 'DISPUTED') {
          hasDisputed = true;
        } else if (item.status === 'CALCULATED') {
          await this.billingRepository.updateBillingItemStatus(item.id, 'APPROVED', now, client);
        }
      }

      const updated: PreInvoiceRecord = {
        ...preInvoice,
        status: hasDisputed ? 'REVIEW' : 'APPROVED',
        approvedBy: toUuidOrNull(actorId) ?? undefined,
        approvedAt: now,
        updatedAt: now,
      };
      await this.billingRepository.savePreInvoice(updated, client);

      if (!hasDisputed && cycle.status === 'REVIEW') {
        cycle.markApproved(now);
        await this.billingRepository.saveCycle(cycle, client);
      }

      return updated;
    });
  }

  /**
   * Abre contestação em um BillingItem preservando intactos o valor original e os fatos operacionais.
   */
  async openDispute(
    tenantId: string,
    billingItemId: string,
    dto: OpenDisputeDto,
    actorId = 'system',
  ): Promise<BillingDisputeRecord> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const item = await this.billingRepository.findBillingItemById(billingItemId, client);
      if (!item) {
        throw new BillingResourceNotFoundError('BillingItem', billingItemId);
      }
      if (item.status === 'INVOICED' || item.status === 'EXCLUDED') {
        throw new BillingDomainError(
          'BILLING_ITEM_NOT_DISPUTABLE',
          `Cannot dispute billing item in status ${item.status}`,
        );
      }

      const preInvoice = await this.billingRepository.findPreInvoiceById(
        item.preInvoiceId,
        client,
      );
      if (!preInvoice) {
        throw new BillingResourceNotFoundError('PreInvoice', item.preInvoiceId);
      }
      const cycle = await this.billingRepository.findCycleById(preInvoice.billingCycleId, client);
      if (!cycle) {
        throw new BillingResourceNotFoundError('BillingCycle', preInvoice.billingCycleId);
      }
      if (dto.actingClientCompanyId && cycle.clientCompanyId !== dto.actingClientCompanyId) {
        throw new BillingClientAccessDeniedError();
      }

      const reason = dto.reason?.trim();
      if (!reason) {
        throw new BillingDomainError('INVALID_DISPUTE', 'Dispute reason is required');
      }

      const now = new Date();
      const dispute: BillingDisputeRecord = {
        id: randomUUID(),
        tenantId,
        billingItemId: item.id,
        openedBy: toUuidOrNull(actorId) ?? undefined,
        reason,
        status: 'OPEN',
        openedAt: now,
        version: 1,
      };

      await this.billingRepository.saveDispute(dispute, client);
      await this.billingRepository.updateBillingItemStatus(item.id, 'DISPUTED', now, client);

      await this.outboxRepository.append(client, {
        eventId: randomUUID(),
        tenantId,
        aggregateType: 'BillingDispute',
        aggregateId: dispute.id,
        aggregateVersion: 1,
        schemaVersion: 1,
        occurredAt: now,
        eventType: 'BillingDisputeOpened',
        payload: {
          disputeId: dispute.id,
          billingItemId: item.id,
          preInvoiceId: preInvoice.id,
          reason: dispute.reason,
        },
      });

      await client.query(
        `INSERT INTO audit.audit_records (
           tenant_id, actor_type, actor_id, action, resource_type, resource_id, after_state
         ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
        [
          tenantId,
          'USER',
          toUuidOrNull(actorId),
          'BILLING_DISPUTE_OPENED',
          'BillingDispute',
          dispute.id,
          JSON.stringify({ billingItemId: item.id, reason: dispute.reason }),
        ],
      );

      return dispute;
    });
  }

  /**
   * Resolve uma contestação. Quando ACCEPTED, nunca edita silenciosamente o valor original do BillingItem:
   * cria um FinancialAdjustment append-only ou marca o item como EXCLUDED, recalculando totais em BigInt.
   */
  async resolveDispute(
    tenantId: string,
    disputeId: string,
    dto: ResolveDisputeDto,
    actorId = 'system',
  ): Promise<{
    dispute: BillingDisputeRecord;
    adjustment?: FinancialAdjustmentRecord;
    preInvoice: PreInvoiceRecord;
  }> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const dispute = await this.billingRepository.findDisputeById(disputeId, client);
      if (!dispute) {
        throw new BillingResourceNotFoundError('BillingDispute', disputeId);
      }
      if (dispute.status !== 'OPEN' && dispute.status !== 'UNDER_REVIEW') {
        throw new BillingDomainError(
          'DISPUTE_ALREADY_RESOLVED',
          `Dispute ${dispute.id} is already in status ${dispute.status}`,
        );
      }

      const item = await this.billingRepository.findBillingItemById(dispute.billingItemId, client);
      if (!item) {
        throw new BillingResourceNotFoundError('BillingItem', dispute.billingItemId);
      }
      const preInvoice = await this.billingRepository.findPreInvoiceById(
        item.preInvoiceId,
        client,
      );
      if (!preInvoice) {
        throw new BillingResourceNotFoundError('PreInvoice', item.preInvoiceId);
      }

      const now = new Date();
      const updatedDispute: BillingDisputeRecord = {
        ...dispute,
        status: dto.decision === 'ACCEPTED' ? 'ACCEPTED' : 'REJECTED',
        resolvedBy: toUuidOrNull(actorId) ?? undefined,
        resolvedAt: now,
        resolution: dto.resolution.trim(),
      };
      await this.billingRepository.saveDispute(updatedDispute, client);

      let adjustment: FinancialAdjustmentRecord | undefined;

      if (dto.decision === 'REJECTED') {
        // Retorna item à fila faturável (APPROVED) mantendo o valor original
        await this.billingRepository.updateBillingItemStatus(item.id, 'APPROVED', now, client);
      } else if (dto.excludeItem) {
        await this.billingRepository.updateBillingItemStatus(item.id, 'EXCLUDED', now, client);
        adjustment = {
          id: randomUUID(),
          tenantId,
          preInvoiceId: preInvoice.id,
          billingItemId: item.id,
          adjustmentType: 'DISPUTE_EXCLUSION',
          amount: '0.0000',
          currencyCode: item.currencyCode,
          reason: `Dispute ${dispute.id} accepted (item excluded): ${dto.resolution}`,
          authorizedBy: toUuidOrNull(actorId) ?? undefined,
          createdAt: now,
        };
        await this.billingRepository.appendAdjustment(adjustment, client);
      } else {
        // Mantém item faturável com valor original intocado + cria crédito append-only negativo
        await this.billingRepository.updateBillingItemStatus(item.id, 'APPROVED', now, client);
        if (dto.creditAdjustmentAmount) {
          const creditMag = MoneyDecimal.parse(dto.creditAdjustmentAmount);
          if (creditMag.isNegative() || creditMag.isZero()) {
            throw new BillingDomainError(
              'INVALID_ADJUSTMENT_AMOUNT',
              'creditAdjustmentAmount must be a positive decimal',
            );
          }
          const negativeCredit = MoneyDecimal.ZERO.subtract(creditMag);
          adjustment = {
            id: randomUUID(),
            tenantId,
            preInvoiceId: preInvoice.id,
            billingItemId: item.id,
            adjustmentType: 'DISPUTE_CREDIT',
            amount: negativeCredit.toNumericString(),
            currencyCode: item.currencyCode,
            reason: `Dispute ${dispute.id} accepted (credit adjustment): ${dto.resolution}`,
            authorizedBy: toUuidOrNull(actorId) ?? undefined,
            createdAt: now,
          };
          await this.billingRepository.appendAdjustment(adjustment, client);
        }
      }

      const [allItems, allAdjustments] = await Promise.all([
        this.billingRepository.listBillingItems(preInvoice.id, client),
        this.billingRepository.listAdjustmentsForPreInvoice(preInvoice.id, client),
      ]);
      const totals = computePreInvoiceTotals(allItems, allAdjustments);
      const updatedPreInvoice: PreInvoiceRecord = {
        ...preInvoice,
        subtotal: totals.subtotal,
        adjustments: totals.adjustments,
        total: totals.total,
        updatedAt: now,
      };
      await this.billingRepository.savePreInvoice(updatedPreInvoice, client);

      await this.outboxRepository.append(client, {
        eventId: randomUUID(),
        tenantId,
        aggregateType: 'BillingDispute',
        aggregateId: updatedDispute.id,
        aggregateVersion: updatedDispute.version + 1,
        schemaVersion: 1,
        occurredAt: now,
        eventType: 'BillingDisputeResolved',
        payload: {
          disputeId: updatedDispute.id,
          decision: updatedDispute.status,
          billingItemId: item.id,
          adjustmentId: adjustment?.id ?? null,
          adjustmentAmount: adjustment?.amount ?? null,
        },
      });

      await client.query(
        `INSERT INTO audit.audit_records (
           tenant_id, actor_type, actor_id, action, resource_type, resource_id, after_state
         ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
        [
          tenantId,
          'USER',
          toUuidOrNull(actorId),
          'BILLING_DISPUTE_RESOLVED',
          'BillingDispute',
          updatedDispute.id,
          JSON.stringify({
            decision: updatedDispute.status,
            billingItemId: item.id,
            adjustmentId: adjustment?.id ?? null,
            newPreInvoiceTotal: updatedPreInvoice.total,
          }),
        ],
      );

      return { dispute: updatedDispute, adjustment, preInvoice: updatedPreInvoice };
    });
  }

  /**
   * Faturamento parcial ou total (Seção 20 de billing.md):
   * Faturaliza somente itens não contestados e ainda não faturados (CALCULATED/APPROVED),
   * preservando itens DISPUTED vinculados ao ciclo original e impedindo faturamento duplicado.
   */
  async createInvoiceFromPreInvoice(
    tenantId: string,
    preInvoiceId: string,
    dto: CreateInvoiceFromPreInvoiceDto = {},
    actorId = 'system',
  ): Promise<{
    invoice: InvoiceRecord;
    invoiceItems: InvoiceItemRecord[];
    cycleStatus: string;
    remainingDisputedItemsCount: number;
  }> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const preInvoice = await this.billingRepository.findPreInvoiceById(preInvoiceId, client);
      if (!preInvoice) {
        throw new BillingResourceNotFoundError('PreInvoice', preInvoiceId);
      }
      const cycle = await this.billingRepository.findCycleById(preInvoice.billingCycleId, client);
      if (!cycle) {
        throw new BillingResourceNotFoundError('BillingCycle', preInvoice.billingCycleId);
      }

      const [allItems, allAdjustments] = await Promise.all([
        this.billingRepository.listBillingItems(preInvoice.id, client),
        this.billingRepository.listAdjustmentsForPreInvoice(preInvoice.id, client),
      ]);

      const billableItems = allItems.filter(
        (i) => i.status === 'CALCULATED' || i.status === 'APPROVED',
      );
      if (billableItems.length === 0) {
        throw new BillingDomainError(
          'NO_BILLABLE_ITEMS_FOR_INVOICE',
          'No undisputed unbilled items available to invoice for this pre-invoice',
        );
      }

      const billableItemIds = new Set(billableItems.map((i) => i.id));
      let subtotal = MoneyDecimal.ZERO;
      for (const item of billableItems) {
        subtotal = subtotal.add(MoneyDecimal.parse(item.amount));
      }

      let adjSum = MoneyDecimal.ZERO;
      for (const adj of allAdjustments) {
        if (adj.billingItemId && billableItemIds.has(adj.billingItemId)) {
          adjSum = adjSum.add(MoneyDecimal.parse(adj.amount));
        }
      }
      const total = subtotal.add(adjSum);
      const now = new Date();
      const issueNow = dto.issueImmediately ?? true;

      const invoice: InvoiceRecord = {
        id: randomUUID(),
        tenantId,
        clientCompanyId: cycle.clientCompanyId,
        contractId: cycle.contractId,
        preInvoiceId: preInvoice.id,
        invoiceNumber:
          dto.invoiceNumber?.trim() || `INV-${now.getUTCFullYear()}-${randomUUID().slice(0, 8).toUpperCase()}`,
        status: issueNow ? 'ISSUED' : 'DRAFT',
        issuedAt: issueNow ? now : undefined,
        dueAt: dto.dueAt ? new Date(dto.dueAt) : new Date(now.getTime() + 15 * 86_400_000),
        subtotal: subtotal.toNumericString(),
        adjustments: adjSum.toNumericString(),
        total: total.toNumericString(),
        currencyCode: preInvoice.currencyCode,
        version: 1,
        createdBy: toUuidOrNull(actorId) ?? undefined,
        createdAt: now,
        updatedAt: now,
      };
      await this.billingRepository.saveInvoice(invoice, client);

      const invoiceItems: InvoiceItemRecord[] = [];
      for (const item of billableItems) {
        const invItem: InvoiceItemRecord = {
          id: randomUUID(),
          tenantId,
          invoiceId: invoice.id,
          billingItemId: item.id,
          amount: item.amount,
          createdAt: now,
        };
        await this.billingRepository.insertInvoiceItem(invItem, client);
        await this.billingRepository.updateBillingItemStatus(item.id, 'INVOICED', now, client);
        invoiceItems.push(invItem);
      }

      const remainingDisputedItemsCount = allItems.filter((i) => i.status === 'DISPUTED').length;
      if (remainingDisputedItemsCount > 0) {
        cycle.markPartial(now);
        await this.billingRepository.savePreInvoice(
          { ...preInvoice, status: 'PARTIALLY_INVOICED', updatedAt: now },
          client,
        );
      } else {
        cycle.markClosed(now);
        await this.billingRepository.savePreInvoice(
          { ...preInvoice, status: 'INVOICED', updatedAt: now },
          client,
        );
      }
      await this.billingRepository.saveCycle(cycle, client);

      await this.outboxRepository.append(client, {
        eventId: randomUUID(),
        tenantId,
        aggregateType: 'Invoice',
        aggregateId: invoice.id,
        aggregateVersion: 1,
        schemaVersion: 1,
        occurredAt: now,
        eventType: issueNow ? 'InvoiceIssued' : 'InvoiceCreated',
        payload: {
          invoiceId: invoice.id,
          preInvoiceId: preInvoice.id,
          billingCycleId: cycle.id,
          invoiceNumber: invoice.invoiceNumber ?? null,
          itemCount: invoiceItems.length,
          total: invoice.total,
          partial: remainingDisputedItemsCount > 0,
        },
      });

      await client.query(
        `INSERT INTO audit.audit_records (
           tenant_id, actor_type, actor_id, action, resource_type, resource_id, after_state
         ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
        [
          tenantId,
          'USER',
          toUuidOrNull(actorId),
          issueNow ? 'INVOICE_ISSUED' : 'INVOICE_CREATED',
          'Invoice',
          invoice.id,
          JSON.stringify({
            preInvoiceId: preInvoice.id,
            itemCount: invoiceItems.length,
            subtotal: invoice.subtotal,
            adjustments: invoice.adjustments,
            total: invoice.total,
            remainingDisputedItemsCount,
          }),
        ],
      );

      return {
        invoice,
        invoiceItems,
        cycleStatus: cycle.status,
        remainingDisputedItemsCount,
      };
    });
  }
}
