import { Inject, Injectable } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { POSTGRES_POOL } from '../../../common/database/database.module';
import { PostgresOutboxRepository } from '../../outbox/infrastructure/postgres-outbox.repository';
import { BillingDomainError } from '../domain/billing.types';
import { MoneyDecimal } from '../domain/money-decimal.vo';
import {
  BILLING_REPOSITORY_TOKEN,
  type IBillingRepository,
} from '../domain/billing.repository';
import {
  FISCAL_PROVIDER_PORT_TOKEN,
  FiscalProviderTimeoutError,
  type IFiscalProviderPort,
} from '../domain/fiscal-provider.port';
import {
  PAYMENT_PROVIDER_PORT_TOKEN,
  type IPaymentProviderPort,
  type PaymentChargeMethod,
} from '../domain/payment-provider.port';
import {
  FISCAL_PAYMENTS_REPOSITORY_TOKEN,
  type IFiscalPaymentsRepository,
} from '../domain/fiscal-payments.repository';
import type {
  ChargeRecord,
  FiscalDocumentRecord,
  PaymentAllocationRecord,
  PaymentRecord,
  ReconciliationRecord,
} from '../domain/fiscal-payments.types';
import { BillingResourceNotFoundError } from './billing-cycle.service';

export interface CreateChargeDto {
  method: PaymentChargeMethod;
  amount?: string;
  expiresAt?: Date | string;
}

export interface PaymentWebhookEventPayload {
  providerEventId: string;
  eventType: 'PAYMENT_RECEIVED' | 'PAYMENT_CONFIRMED';
  providerTransactionId: string;
  providerChargeId?: string;
  amount: string;
  currencyCode?: string;
  receivedAt?: string;
}

export interface ManualReconcileDto {
  chargeId: string;
  allocatedAmount: string;
  reason: string;
}

export class InvalidWebhookSignatureError extends Error {
  public readonly code = 'INVALID_WEBHOOK_SIGNATURE';

  constructor() {
    super('Provider webhook signature verification failed');
    this.name = 'InvalidWebhookSignatureError';
  }
}

function toUuidOrNull(val?: string | null): string | null {
  if (!val) return null;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val)
    ? val
    : null;
}

@Injectable()
export class FiscalAndPaymentsService {
  constructor(
    @Inject(POSTGRES_POOL)
    private readonly pool: Pool,
    @Inject(BILLING_REPOSITORY_TOKEN)
    private readonly billingRepository: IBillingRepository,
    @Inject(FISCAL_PAYMENTS_REPOSITORY_TOKEN)
    private readonly fiscalPaymentsRepository: IFiscalPaymentsRepository,
    @Inject(FISCAL_PROVIDER_PORT_TOKEN)
    private readonly fiscalProvider: IFiscalProviderPort,
    @Inject(PAYMENT_PROVIDER_PORT_TOKEN)
    private readonly paymentProvider: IPaymentProviderPort,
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
   * Emissão fiscal NFS-e com business idempotency (Seção 23 de billing.md).
   * Após timeout (`TIMEOUT_UNKNOWN`), SEMPRE consulta `fiscalProvider.getStatus(externalRef)`
   * antes de tentar emitir novamente, impedindo nota fiscal duplicada!
   */
  async issueFiscalDocument(
    tenantId: string,
    invoiceId: string,
    actorId = 'system',
  ): Promise<{
    document: FiscalDocumentRecord;
    reconciledFromTimeout: boolean;
    idempotentReplay: boolean;
  }> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const invoice = await this.billingRepository.findInvoiceById(invoiceId, client);
      if (!invoice) {
        throw new BillingResourceNotFoundError('Invoice', invoiceId);
      }
      if (invoice.status === 'CANCELLED') {
        throw new BillingDomainError(
          'INVOICE_CANCELLED',
          'Cannot issue fiscal document for cancelled invoice',
        );
      }

      const idempotencyKey = `nfse:${tenantId}:${invoice.id}`;
      const externalReference = `ext_nfse_${invoice.id}`;
      const now = new Date();

      const existing = await this.fiscalPaymentsRepository.findFiscalDocumentByIdempotencyKey(
        idempotencyKey,
        client,
      );

      if (existing?.status === 'AUTHORIZED') {
        return {
          document: existing,
          reconciledFromTimeout: false,
          idempotentReplay: true,
        };
      }

      // Se houve tentativa anterior em TIMEOUT_UNKNOWN, consulta status no provedor ANTES de re-emitir
      if (existing && existing.status === 'TIMEOUT_UNKNOWN') {
        const remoteStatus = await this.fiscalProvider.getStatus(existing.externalReference);
        if (remoteStatus.found && remoteStatus.status === 'AUTHORIZED') {
          const reconciled: FiscalDocumentRecord = {
            ...existing,
            status: 'AUTHORIZED',
            documentNumber: remoteStatus.documentNumber ?? existing.documentNumber,
            issuedAt: remoteStatus.issuedAt ?? now,
            lastError: undefined,
            updatedAt: now,
          };
          await this.fiscalPaymentsRepository.saveFiscalDocument(reconciled, client);
          await this.fiscalPaymentsRepository.updateInvoiceFiscalLink(
            invoice.id,
            reconciled.provider,
            reconciled.documentNumber ?? reconciled.externalReference,
            now,
            client,
          );
          await this.outboxRepository.append(client, {
            eventId: randomUUID(),
            tenantId,
            aggregateType: 'FiscalDocument',
            aggregateId: reconciled.id,
            aggregateVersion: reconciled.version + 1,
            schemaVersion: 1,
            occurredAt: now,
            eventType: 'FiscalDocumentAuthorized',
            payload: {
              fiscalDocumentId: reconciled.id,
              invoiceId: invoice.id,
              documentNumber: reconciled.documentNumber ?? null,
              reconciledFromTimeout: true,
            },
          });
          return {
            document: reconciled,
            reconciledFromTimeout: true,
            idempotentReplay: false,
          };
        }
      }

      // Cria ou reutiliza registro local antes de chamar provider externo
      const doc: FiscalDocumentRecord = existing ?? {
        id: randomUUID(),
        tenantId,
        invoiceId: invoice.id,
        provider: this.fiscalProvider.providerName,
        idempotencyKey,
        externalReference,
        status: 'ISSUING',
        payloadMetadata: {},
        version: 1,
        createdBy: toUuidOrNull(actorId) ?? undefined,
        createdAt: now,
        updatedAt: now,
      };
      await this.fiscalPaymentsRepository.saveFiscalDocument(doc, client);

      try {
        const resp = await this.fiscalProvider.issue({
          tenantId,
          invoiceId: invoice.id,
          idempotencyKey,
          externalReference: doc.externalReference,
          totalAmount: invoice.total,
          currencyCode: invoice.currencyCode,
          invoiceNumber: invoice.invoiceNumber,
        });

        const updatedDoc: FiscalDocumentRecord = {
          ...doc,
          status: resp.status,
          documentNumber: resp.documentNumber,
          issuedAt: resp.issuedAt,
          payloadMetadata: resp.metadata ?? {},
          lastError: undefined,
          updatedAt: now,
        };
        await this.fiscalPaymentsRepository.saveFiscalDocument(updatedDoc, client);

        if (resp.status === 'AUTHORIZED') {
          await this.fiscalPaymentsRepository.updateInvoiceFiscalLink(
            invoice.id,
            updatedDoc.provider,
            updatedDoc.documentNumber ?? updatedDoc.externalReference,
            now,
            client,
          );
        }

        await this.outboxRepository.append(client, {
          eventId: randomUUID(),
          tenantId,
          aggregateType: 'FiscalDocument',
          aggregateId: updatedDoc.id,
          aggregateVersion: updatedDoc.version,
          schemaVersion: 1,
          occurredAt: now,
          eventType: 'FiscalDocumentAuthorized',
          payload: {
            fiscalDocumentId: updatedDoc.id,
            invoiceId: invoice.id,
            documentNumber: updatedDoc.documentNumber ?? null,
            provider: updatedDoc.provider,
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
            'FISCAL_DOCUMENT_ISSUED',
            'FiscalDocument',
            updatedDoc.id,
            JSON.stringify({
              invoiceId: invoice.id,
              status: updatedDoc.status,
              documentNumber: updatedDoc.documentNumber ?? null,
            }),
          ],
        );

        return {
          document: updatedDoc,
          reconciledFromTimeout: false,
          idempotentReplay: false,
        };
      } catch (err) {
        if (err instanceof FiscalProviderTimeoutError) {
          // Persiste TIMEOUT_UNKNOWN de forma controlada (commita a transação e devolve estado seguro)
          const timedOutDoc: FiscalDocumentRecord = {
            ...doc,
            status: 'TIMEOUT_UNKNOWN',
            lastError: err.message,
            updatedAt: now,
          };
          await this.fiscalPaymentsRepository.saveFiscalDocument(timedOutDoc, client);
          return {
            document: timedOutDoc,
            reconciledFromTimeout: false,
            idempotentReplay: false,
          };
        }
        throw err;
      }
    });
  }

  /**
   * Gera cobrança PIX ou Boleto vinculada à Invoice via IPaymentProviderPort (BILL-07).
   */
  async createCharge(
    tenantId: string,
    invoiceId: string,
    dto: CreateChargeDto,
    actorId = 'system',
  ): Promise<ChargeRecord> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const invoice = await this.billingRepository.findInvoiceById(invoiceId, client);
      if (!invoice) {
        throw new BillingResourceNotFoundError('Invoice', invoiceId);
      }
      if (invoice.status === 'PAID' || invoice.status === 'CANCELLED') {
        throw new BillingDomainError(
          'INVOICE_NOT_CHARGEABLE',
          `Cannot create charge for invoice in status ${invoice.status}`,
        );
      }

      const existingAllocs = await this.fiscalPaymentsRepository.listAllocationsForInvoice(
        invoice.id,
        client,
      );
      let paid = MoneyDecimal.ZERO;
      for (const a of existingAllocs) {
        paid = paid.add(MoneyDecimal.parse(a.allocatedAmount));
      }
      const remaining = MoneyDecimal.parse(invoice.total).subtract(paid);
      const requested = dto.amount ? MoneyDecimal.parse(dto.amount) : remaining;
      if (requested.isNegative() || requested.isZero()) {
        throw new BillingDomainError('INVALID_CHARGE_AMOUNT', 'Charge amount must be > 0');
      }

      const now = new Date();
      const expiresAt = dto.expiresAt
        ? new Date(dto.expiresAt)
        : new Date(now.getTime() + 3 * 86_400_000);

      const providerResp = await this.paymentProvider.createCharge({
        tenantId,
        invoiceId: invoice.id,
        method: dto.method,
        amount: requested.toFixed(2),
        currencyCode: invoice.currencyCode,
        expiresAt,
      });

      const charge: ChargeRecord = {
        id: randomUUID(),
        tenantId,
        invoiceId: invoice.id,
        provider: providerResp.provider,
        providerChargeId: providerResp.providerChargeId,
        method: dto.method,
        status: providerResp.status,
        amount: requested.toNumericString(),
        currencyCode: invoice.currencyCode,
        paymentReference: providerResp.paymentReference,
        expiresAt: providerResp.expiresAt,
        version: 1,
        createdAt: now,
        updatedAt: now,
      };
      await this.fiscalPaymentsRepository.saveCharge(charge, client);

      await this.outboxRepository.append(client, {
        eventId: randomUUID(),
        tenantId,
        aggregateType: 'Charge',
        aggregateId: charge.id,
        aggregateVersion: 1,
        schemaVersion: 1,
        occurredAt: now,
        eventType: 'PaymentChargeCreated',
        payload: {
          chargeId: charge.id,
          invoiceId: invoice.id,
          method: charge.method,
          amount: charge.amount,
          providerChargeId: charge.providerChargeId ?? null,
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
          'PAYMENT_CHARGE_CREATED',
          'Charge',
          charge.id,
          JSON.stringify({
            invoiceId: invoice.id,
            method: charge.method,
            amount: charge.amount,
            providerChargeId: charge.providerChargeId ?? null,
          }),
        ],
      );

      return charge;
    });
  }

  /**
   * Recebe webhook assinado do provedor de pagamentos (Seção 33 de billing.md, BILL-08):
   * 1. Valida assinatura HMAC-SHA256;
   * 2. Deduplica por `(tenant_id, provider, provider_event_id)`;
   * 3. Normaliza em `billing.payments` e executa auto-reconciliação (parcial, integral ou overpayment).
   */
  async receivePaymentWebhook(
    tenantId: string,
    rawBody: string,
    signatureHeader: string,
    payload: PaymentWebhookEventPayload,
  ): Promise<{
    duplicate: boolean;
    payment?: PaymentRecord;
    allocation?: PaymentAllocationRecord;
    reconciliation?: ReconciliationRecord;
    invoiceStatus?: string;
    overpaymentRemaining?: string;
  }> {
    // 1. Verificação criptográfica da assinatura ANTES de abrir transação de mutação
    if (!this.paymentProvider.verifyWebhookSignature(rawBody, signatureHeader)) {
      throw new InvalidWebhookSignatureError();
    }

    return this.withTenantTransaction(tenantId, async (client) => {
      const now = new Date();
      const payloadHash = createHash('sha256').update(rawBody).digest('hex');

      // 2. Deduplicação atômica por provider_event_id
      const receiptRes = await this.fiscalPaymentsRepository.tryInsertWebhookReceipt(
        {
          id: randomUUID(),
          tenantId,
          provider: this.paymentProvider.providerName,
          providerEventId: payload.providerEventId,
          eventType: payload.eventType,
          signatureVerified: true,
          payloadHash,
          processedAt: now,
        },
        client,
      );

      if (!receiptRes.inserted) {
        return { duplicate: true };
      }

      const paymentAmount = MoneyDecimal.parse(payload.amount);
      if (paymentAmount.isNegative() || paymentAmount.isZero()) {
        throw new BillingDomainError('INVALID_PAYMENT_AMOUNT', 'Payment amount must be > 0');
      }

      // 3. Normalização idempotente em billing.payments
      const upsertPay = await this.fiscalPaymentsRepository.upsertPaymentIdempotent(
        {
          id: randomUUID(),
          tenantId,
          provider: this.paymentProvider.providerName,
          providerTransactionId: payload.providerTransactionId,
          amount: paymentAmount.toNumericString(),
          currencyCode: payload.currencyCode ?? 'BRL',
          receivedAt: payload.receivedAt ? new Date(payload.receivedAt) : now,
          status: 'RECEIVED',
          rawReference: payload.providerChargeId,
          createdAt: now,
          updatedAt: now,
        },
        client,
      );
      const payment = upsertPay.payment;

      // 4. Auto-reconciliação contra Charge + Invoice
      const charge = payload.providerChargeId
        ? await this.fiscalPaymentsRepository.findChargeByProviderId(
            this.paymentProvider.providerName,
            payload.providerChargeId,
            client,
          )
        : null;

      if (!charge) {
        await this.fiscalPaymentsRepository.updatePaymentStatus(payment.id, 'UNMATCHED', now, client);
        const rec: ReconciliationRecord = {
          id: randomUUID(),
          tenantId,
          paymentId: payment.id,
          status: 'UNMATCHED',
          method: 'AUTO',
          reason: 'No matching charge found for providerChargeId',
          createdAt: now,
        };
        await this.fiscalPaymentsRepository.insertReconciliation(rec, client);
        return {
          duplicate: false,
          payment: { ...payment, status: 'UNMATCHED' },
          reconciliation: rec,
        };
      }

      const invoice = await this.billingRepository.findInvoiceById(charge.invoiceId, client);
      if (!invoice) {
        throw new BillingResourceNotFoundError('Invoice', charge.invoiceId);
      }

      const existingInvoiceAllocs = await this.fiscalPaymentsRepository.listAllocationsForInvoice(
        invoice.id,
        client,
      );
      let alreadyPaidOnInvoice = MoneyDecimal.ZERO;
      for (const a of existingInvoiceAllocs) {
        alreadyPaidOnInvoice = alreadyPaidOnInvoice.add(MoneyDecimal.parse(a.allocatedAmount));
      }

      const invoiceTotal = MoneyDecimal.parse(invoice.total);
      const remainingOnInvoice = invoiceTotal.subtract(alreadyPaidOnInvoice);

      let toAllocate = paymentAmount;
      let overpayment = MoneyDecimal.ZERO;
      if (remainingOnInvoice.isNegative() || remainingOnInvoice.isZero()) {
        toAllocate = MoneyDecimal.ZERO;
        overpayment = paymentAmount;
      } else if (paymentAmount.rawScaled > remainingOnInvoice.rawScaled) {
        toAllocate = remainingOnInvoice;
        overpayment = paymentAmount.subtract(remainingOnInvoice);
      }

      let allocation: PaymentAllocationRecord | undefined;
      if (!toAllocate.isZero()) {
        allocation = {
          id: randomUUID(),
          tenantId,
          paymentId: payment.id,
          chargeId: charge.id,
          invoiceId: invoice.id,
          allocatedAmount: toAllocate.toNumericString(),
          createdAt: now,
        };
        await this.fiscalPaymentsRepository.insertAllocation(allocation, client);
      }

      const newPaidOnInvoice = alreadyPaidOnInvoice.add(toAllocate);
      const newInvoiceStatus =
        newPaidOnInvoice.rawScaled >= invoiceTotal.rawScaled ? 'PAID' : 'PARTIALLY_PAID';
      await this.billingRepository.saveInvoice(
        { ...invoice, status: newInvoiceStatus, updatedAt: now },
        client,
      );

      // Atualiza Charge status com base nas alocações da charge
      const chargeAllocs = await this.fiscalPaymentsRepository.listAllocationsForCharge(
        charge.id,
        client,
      );
      let chargePaid = MoneyDecimal.ZERO;
      for (const a of chargeAllocs) {
        chargePaid = chargePaid.add(MoneyDecimal.parse(a.allocatedAmount));
      }
      const newChargeStatus =
        chargePaid.rawScaled >= MoneyDecimal.parse(charge.amount).rawScaled
          ? 'PAID'
          : 'PARTIALLY_PAID';
      await this.fiscalPaymentsRepository.saveCharge(
        {
          ...charge,
          status: newChargeStatus,
          paidAt: newChargeStatus === 'PAID' ? now : charge.paidAt,
          updatedAt: now,
        },
        client,
      );

      let paymentStatus: PaymentRecord['status'] = 'RECONCILED';
      let recStatus: ReconciliationRecord['status'] = 'MATCHED';
      let recReason = 'Auto-reconciled via signed provider webhook';

      if (!overpayment.isZero()) {
        paymentStatus = 'OVERPAID';
        recStatus = 'OVERPAYMENT_REVIEW';
        recReason = `Overpayment detected: unallocated surplus of ${overpayment.toNumericString()} ${payment.currencyCode}`;
      } else if (newInvoiceStatus === 'PARTIALLY_PAID') {
        paymentStatus = 'RECONCILED';
        recStatus = 'PARTIAL';
        recReason = `Partial payment applied; remaining invoice balance is ${invoiceTotal.subtract(newPaidOnInvoice).toNumericString()}`;
      }

      await this.fiscalPaymentsRepository.updatePaymentStatus(payment.id, paymentStatus, now, client);

      const reconciliation: ReconciliationRecord = {
        id: randomUUID(),
        tenantId,
        paymentId: payment.id,
        chargeId: charge.id,
        invoiceId: invoice.id,
        status: recStatus,
        method: 'AUTO',
        reason: recReason,
        createdAt: now,
      };
      await this.fiscalPaymentsRepository.insertReconciliation(reconciliation, client);

      await this.outboxRepository.append(client, {
        eventId: randomUUID(),
        tenantId,
        aggregateType: 'Payment',
        aggregateId: payment.id,
        aggregateVersion: 1,
        schemaVersion: 1,
        occurredAt: now,
        eventType: 'PaymentReconciled',
        payload: {
          paymentId: payment.id,
          invoiceId: invoice.id,
          chargeId: charge.id,
          allocatedAmount: toAllocate.toNumericString(),
          invoiceStatus: newInvoiceStatus,
          reconciliationStatus: recStatus,
          overpaymentRemaining: overpayment.toNumericString(),
        },
      });

      return {
        duplicate: false,
        payment: { ...payment, status: paymentStatus },
        allocation,
        reconciliation,
        invoiceStatus: newInvoiceStatus,
        overpaymentRemaining: overpayment.toNumericString(),
      };
    });
  }

  /**
   * Conciliação manual auditada (Seção 32 de billing.md).
   * Valida que a soma das alocações nunca excede `payment.amount`, grava `MANUAL` em reconciliations
   * e registra auditoria imutável + Outbox.
   */
  async manualReconcile(
    tenantId: string,
    paymentId: string,
    dto: ManualReconcileDto,
    actorId = 'system',
  ): Promise<{
    allocation: PaymentAllocationRecord;
    reconciliation: ReconciliationRecord;
    invoiceStatus: string;
  }> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const reason = dto.reason?.trim();
      if (!reason) {
        throw new BillingDomainError('RECONCILIATION_REASON_REQUIRED', 'Manual reconciliation requires a reason');
      }

      const payment = await this.fiscalPaymentsRepository.findPaymentById(paymentId, client);
      if (!payment) {
        throw new BillingResourceNotFoundError('Payment', paymentId);
      }

      const charge = await this.fiscalPaymentsRepository.findChargeById(dto.chargeId, client);
      if (!charge) {
        throw new BillingResourceNotFoundError('Charge', dto.chargeId);
      }

      const invoice = await this.billingRepository.findInvoiceById(charge.invoiceId, client);
      if (!invoice) {
        throw new BillingResourceNotFoundError('Invoice', charge.invoiceId);
      }

      const reqAlloc = MoneyDecimal.parse(dto.allocatedAmount);
      if (reqAlloc.isNegative() || reqAlloc.isZero()) {
        throw new BillingDomainError('INVALID_ALLOCATION_AMOUNT', 'allocatedAmount must be > 0');
      }

      // Garante invariante: soma de alocações do pagamento <= payment.amount
      const existingPaymentAllocs = await this.fiscalPaymentsRepository.listAllocationsForPayment(
        payment.id,
        client,
      );
      let usedFromPayment = MoneyDecimal.ZERO;
      for (const a of existingPaymentAllocs) {
        usedFromPayment = usedFromPayment.add(MoneyDecimal.parse(a.allocatedAmount));
      }
      const totalAfter = usedFromPayment.add(reqAlloc);
      if (totalAfter.rawScaled > MoneyDecimal.parse(payment.amount).rawScaled) {
        throw new BillingDomainError(
          'ALLOCATION_EXCEEDS_PAYMENT_AMOUNT',
          `Total allocations (${totalAfter.toNumericString()}) would exceed payment amount (${payment.amount})`,
        );
      }

      const now = new Date();
      const allocation: PaymentAllocationRecord = {
        id: randomUUID(),
        tenantId,
        paymentId: payment.id,
        chargeId: charge.id,
        invoiceId: invoice.id,
        allocatedAmount: reqAlloc.toNumericString(),
        createdAt: now,
      };
      await this.fiscalPaymentsRepository.insertAllocation(allocation, client);

      const invoiceAllocs = await this.fiscalPaymentsRepository.listAllocationsForInvoice(
        invoice.id,
        client,
      );
      let invoicePaid = MoneyDecimal.ZERO;
      for (const a of invoiceAllocs) {
        invoicePaid = invoicePaid.add(MoneyDecimal.parse(a.allocatedAmount));
      }
      const newInvoiceStatus =
        invoicePaid.rawScaled >= MoneyDecimal.parse(invoice.total).rawScaled
          ? 'PAID'
          : 'PARTIALLY_PAID';
      await this.billingRepository.saveInvoice(
        { ...invoice, status: newInvoiceStatus, updatedAt: now },
        client,
      );

      const newPaymentStatus =
        totalAfter.rawScaled === MoneyDecimal.parse(payment.amount).rawScaled
          ? 'RECONCILED'
          : 'PARTIALLY_ALLOCATED';
      await this.fiscalPaymentsRepository.updatePaymentStatus(
        payment.id,
        newPaymentStatus,
        now,
        client,
      );

      const reconciliation: ReconciliationRecord = {
        id: randomUUID(),
        tenantId,
        paymentId: payment.id,
        chargeId: charge.id,
        invoiceId: invoice.id,
        status: newInvoiceStatus === 'PAID' ? 'MATCHED' : 'PARTIAL',
        method: 'MANUAL',
        reconciledBy: toUuidOrNull(actorId) ?? undefined,
        reason,
        createdAt: now,
      };
      await this.fiscalPaymentsRepository.insertReconciliation(reconciliation, client);

      await this.outboxRepository.append(client, {
        eventId: randomUUID(),
        tenantId,
        aggregateType: 'Reconciliation',
        aggregateId: reconciliation.id,
        aggregateVersion: 1,
        schemaVersion: 1,
        occurredAt: now,
        eventType: 'PaymentManuallyReconciled',
        payload: {
          reconciliationId: reconciliation.id,
          paymentId: payment.id,
          chargeId: charge.id,
          invoiceId: invoice.id,
          allocatedAmount: allocation.allocatedAmount,
          reason,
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
          'MANUAL_PAYMENT_RECONCILIATION',
          'Reconciliation',
          reconciliation.id,
          JSON.stringify({
            paymentId: payment.id,
            chargeId: charge.id,
            invoiceId: invoice.id,
            allocatedAmount: allocation.allocatedAmount,
            reason,
            invoiceStatus: newInvoiceStatus,
          }),
        ],
      );

      return {
        allocation,
        reconciliation,
        invoiceStatus: newInvoiceStatus,
      };
    });
  }
}
