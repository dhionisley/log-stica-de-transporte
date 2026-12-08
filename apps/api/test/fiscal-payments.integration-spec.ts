import * as path from 'node:path';
import { Pool } from 'pg';
import { createRlsAppPool } from './helpers/rls-test-pool';
import { MigrationRunner } from '../src/tooling/migration-runner';
import { PostgresOutboxRepository } from '../src/modules/outbox/infrastructure/postgres-outbox.repository';
import { PostgresTenantRepository } from '../src/modules/platform/infrastructure/postgres-tenant.repository';
import { TenantManagementService } from '../src/modules/platform/application/tenant-management.service';
import { PostgresClientCompanyRepository } from '../src/modules/clients/infrastructure/postgres-client-company.repository';
import { ClientCompanyManagementService } from '../src/modules/clients/application/client-company-management.service';
import { PostgresWorkforceRepository } from '../src/modules/workforce/infrastructure/postgres-workforce.repository';
import { WorkforceManagementService } from '../src/modules/workforce/application/workforce-management.service';
import { PostgresVehicleRepository } from '../src/modules/fleet/infrastructure/postgres-vehicle.repository';
import { VehicleManagementService } from '../src/modules/fleet/application/vehicle-management.service';
import { PostgresTripRepository } from '../src/modules/trips/infrastructure/postgres-trip.repository';
import { TripManagementService } from '../src/modules/trips/application/trip-management.service';
import { PostgresContractRepository } from '../src/modules/billing/infrastructure/postgres-contract.repository';
import { ContractManagementService } from '../src/modules/billing/application/contract-management.service';
import { PostgresBillingRepository } from '../src/modules/billing/infrastructure/postgres-billing.repository';
import { BillingCycleService } from '../src/modules/billing/application/billing-cycle.service';
import { PostgresFiscalPaymentsRepository } from '../src/modules/billing/infrastructure/postgres-fiscal-payments.repository';
import { SimulatedPixBoletoPaymentAdapter } from '../src/modules/billing/infrastructure/simulated-pix-boleto-payment.adapter';
import {
  FiscalAndPaymentsService,
  InvalidWebhookSignatureError,
} from '../src/modules/billing/application/fiscal-and-payments.service';
import {
  FiscalProviderTimeoutError,
  type FiscalIssueRequest,
  type FiscalIssueResponse,
  type FiscalStatusResponse,
  type IFiscalProviderPort,
} from '../src/modules/billing/domain/fiscal-provider.port';
import { BillingDomainError } from '../src/modules/billing/domain/billing.types';

const baseConnectionString =
  process.env.TEST_DATABASE_URL ??
  'postgresql://transport:transport@127.0.0.1:5432/transport';

function getDbUrlForDatabase(dbName: string): string {
  const url = new URL(baseConnectionString);
  url.pathname = `/${dbName}`;
  return url.toString();
}

/**
 * Provider fiscal de teste que simula um timeout na 1ª chamada onde o provedor
 * na verdade autorizou a NFS-e, para provar que o retry consulta `getStatus`
 * e NUNCA chama `issue()` uma segunda vez (Gate M12).
 */
class TimeoutThenAuthorizedFiscalAdapter implements IFiscalProviderPort {
  readonly providerName = 'TEST_TIMEOUT_NFSE';
  issueCallCount = 0;
  getStatusCallCount = 0;
  private authorizedRefs = new Map<string, string>();

  async issue(request: FiscalIssueRequest): Promise<FiscalIssueResponse> {
    this.issueCallCount++;
    if (this.issueCallCount === 1) {
      this.authorizedRefs.set(request.externalReference, 'NFSE-TIMEOUT-RECOVERY-001');
      throw new FiscalProviderTimeoutError('Simulated HTTP 504 timeout after remote commit');
    }
    return {
      provider: this.providerName,
      externalReference: request.externalReference,
      documentNumber: 'NFSE-DUPLICATE-SHOULD-NOT-HAPPEN',
      status: 'AUTHORIZED',
      issuedAt: new Date(),
    };
  }

  async cancel(): Promise<{ cancelled: boolean }> {
    return { cancelled: true };
  }

  async getStatus(externalReference: string): Promise<FiscalStatusResponse> {
    this.getStatusCallCount++;
    const num = this.authorizedRefs.get(externalReference);
    if (!num) {
      return { found: false, externalReference, status: 'NOT_FOUND' };
    }
    return {
      found: true,
      externalReference,
      documentNumber: num,
      status: 'AUTHORIZED',
      issuedAt: new Date(),
    };
  }
}

describe('Fiscal, Payments (PIX/Boleto), Signed Webhooks & Reconciliation PostgreSQL Integration (M12)', () => {
  const adminPool = new Pool({ connectionString: baseConnectionString });
  adminPool.on('error', () => undefined);
  const realMigrationsDir = path.resolve(__dirname, '../../../infrastructure/migrations');

  const testDbName = `test_m12_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
  let testPool: Pool;
  let appPool: Pool;

  let fiscalAdapter: TimeoutThenAuthorizedFiscalAdapter;
  let paymentAdapter: SimulatedPixBoletoPaymentAdapter;
  let fiscalPaymentsService: FiscalAndPaymentsService;

  let tenantAId: string;
  let tenantBId: string;
  let invoiceId: string;
  let secondInvoiceId: string;

  beforeAll(async () => {
    await adminPool.query(`CREATE DATABASE ${testDbName}`);
    testPool = new Pool({ connectionString: getDbUrlForDatabase(testDbName), max: 5 });
    testPool.on('error', () => undefined);

    const runner = new MigrationRunner(testPool, {
      log: () => undefined,
      warn: () => undefined,
      error: () => undefined,
    });
    await runner.run(realMigrationsDir);

    appPool = await createRlsAppPool(testPool, baseConnectionString, testDbName);

    const outboxRepo = new PostgresOutboxRepository();
    const tenantService = new TenantManagementService(
      appPool,
      new PostgresTenantRepository(),
      outboxRepo,
    );
    const clientRepo = new PostgresClientCompanyRepository(appPool);
    const clientService = new ClientCompanyManagementService(appPool, clientRepo, outboxRepo);
    const workforceRepo = new PostgresWorkforceRepository(appPool);
    const workforceService = new WorkforceManagementService(appPool, workforceRepo, outboxRepo);
    const vehicleRepo = new PostgresVehicleRepository(appPool);
    const vehicleService = new VehicleManagementService(appPool, vehicleRepo, workforceRepo, outboxRepo);
    const tripRepo = new PostgresTripRepository(appPool);
    const tripService = new TripManagementService(
      appPool,
      tripRepo,
      clientRepo,
      workforceRepo,
      vehicleRepo,
      outboxRepo,
    );
    const contractRepo = new PostgresContractRepository(appPool);
    const contractService = new ContractManagementService(appPool, contractRepo, outboxRepo);
    const billingRepo = new PostgresBillingRepository(appPool);
    const billingService = new BillingCycleService(appPool, contractRepo, billingRepo, outboxRepo);

    fiscalAdapter = new TimeoutThenAuthorizedFiscalAdapter();
    paymentAdapter = new SimulatedPixBoletoPaymentAdapter('m12-integration-secret');
    fiscalPaymentsService = new FiscalAndPaymentsService(
      appPool,
      billingRepo,
      new PostgresFiscalPaymentsRepository(appPool),
      fiscalAdapter,
      paymentAdapter,
      outboxRepo,
    );

    tenantAId = (
      await tenantService.provisionTenant({
        legalName: 'M12 Tenant A',
        slug: `m12-a-${Date.now()}`,
      })
    ).id;
    tenantBId = (
      await tenantService.provisionTenant({
        legalName: 'M12 Tenant B',
        slug: `m12-b-${Date.now()}`,
      })
    ).id;

    const companyAId = (
      await clientService.create(tenantAId, {
        legalName: 'Empresa Fiscal M12 S/A',
        commercialName: 'Fiscal M12',
        taxId: '33.000.167/0001-01',
      })
    ).id;

    const pDrv = await workforceService.createPerson(tenantAId, {
      fullName: 'Motorista M12',
      documentRef: '529.982.247-25',
    });
    const driver = await workforceService.createDriver(tenantAId, {
      personId: pDrv.id,
      licenseNumber: 'CNH-M12-01',
      licenseCategory: 'D',
      licenseExpiresAt: new Date('2028-12-31T00:00:00.000Z'),
    });
    const pPax = await workforceService.createPerson(tenantAId, {
      fullName: 'Passageiro M12',
      documentRef: '111.444.777-35',
    });
    const emp = await workforceService.createEmployee(tenantAId, { personId: pPax.id });
    const van = await vehicleService.create(tenantAId, {
      fleetCode: 'VAN-M12',
      plate: 'FIS1A23',
      category: 'VAN',
      capacity: 15,
    });

    const contract = await contractService.createContract(tenantAId, {
      clientCompanyId: companyAId,
      contractNumber: 'CTR-M12-01',
      title: 'Contrato M12 R$ 1000 por viagem',
    });
    const ver = await contractService.createContractVersion(tenantAId, contract.id, {
      validFrom: '2026-12-01T00:00:00.000Z',
      rules: [
        {
          ruleCode: 'FLAT_1000',
          ruleType: 'PER_TRIP',
          priority: 1,
          parameters: { unitPrice: '1000.00' },
        },
      ],
    });
    await contractService.activateContractVersion(tenantAId, contract.id, ver.id);

    // Gera 2 viagens concluídas de R$ 1000,00 cada em 2 ciclos distintos para testar 2 faturas
    for (const [idx, day] of [
      [1, '05'],
      [2, '10'],
    ] as const) {
      const t = await tripService.planTrip(tenantAId, {
        clientCompanyId: companyAId,
        plannedStartAt: new Date(`2026-12-${day}T07:00:00.000Z`),
        plannedEndAt: new Date(`2026-12-${day}T08:00:00.000Z`),
        driverId: driver.id,
        vehicleId: van.id,
        stops: [
          { sequenceNo: 1, stopType: 'PICKUP', locationSnapshot: { name: 'A' }, point: { latitude: -23.55, longitude: -46.63 } },
          { sequenceNo: 2, stopType: 'DROPOFF', locationSnapshot: { name: 'B' }, point: { latitude: -23.6, longitude: -46.68 } },
        ],
        passengers: [{ employeeId: emp.id, pickupSequenceNo: 1, dropoffSequenceNo: 2 }],
      });
      await tripService.confirmTrip(tenantAId, t.id);
      await tripService.dispatchTrip(tenantAId, t.id);
      await tripService.completeTrip(tenantAId, t.id);

      const cycle = await billingService.openCycle(tenantAId, {
        contractId: contract.id,
        periodStart: `2026-12-${day}T00:00:00.000Z`,
        periodEnd: `2026-12-${day}T23:59:59.000Z`,
      });
      const calc = await billingService.calculatePreInvoice(tenantAId, cycle.cycle.id);
      const inv = await billingService.createInvoiceFromPreInvoice(tenantAId, calc.preInvoice.id);
      if (idx === 1) invoiceId = inv.invoice.id;
      else secondInvoiceId = inv.invoice.id;
    }
  });

  afterAll(async () => {
    if (appPool) await appPool.end();
    if (testPool) await testPool.end();
    await adminPool.query(`
      SELECT pg_terminate_backend(pid)
      FROM pg_stat_activity
      WHERE datname = '${testDbName}' AND pid <> pg_backend_pid();
    `);
    await adminPool.query(`DROP DATABASE IF EXISTS ${testDbName}`);
    await adminPool.end();
  });

  it('prevents duplicate NFS-e issuance after provider timeout by querying status before retrying', async () => {
    // 1ª tentativa: timeout -> persiste TIMEOUT_UNKNOWN
    const attempt1 = await fiscalPaymentsService.issueFiscalDocument(tenantAId, invoiceId);
    expect(attempt1.document.status).toBe('TIMEOUT_UNKNOWN');
    expect(fiscalAdapter.issueCallCount).toBe(1);

    // 2ª tentativa: consulta getStatus -> reconcilia para AUTHORIZED sem chamar issue() novamente!
    const attempt2 = await fiscalPaymentsService.issueFiscalDocument(tenantAId, invoiceId);
    expect(attempt2.document.status).toBe('AUTHORIZED');
    expect(attempt2.reconciledFromTimeout).toBe(true);
    expect(attempt2.document.documentNumber).toBe('NFSE-TIMEOUT-RECOVERY-001');
    expect(fiscalAdapter.issueCallCount).toBe(1); // ZERO emissão duplicada!
    expect(fiscalAdapter.getStatusCallCount).toBe(1);

    // 3ª tentativa: idempotent replay imediato
    const attempt3 = await fiscalPaymentsService.issueFiscalDocument(tenantAId, invoiceId);
    expect(attempt3.idempotentReplay).toBe(true);
    expect(fiscalAdapter.issueCallCount).toBe(1);

    // RLS: Tenant B não emite nem vê fatura do Tenant A
    await expect(fiscalPaymentsService.issueFiscalDocument(tenantBId, invoiceId)).rejects.toThrow();
  });

  it('validates webhook HMAC signature, deduplicates replays, settles invoice via partial payments (600 + 400), and audits manual reconciliation', async () => {
    // Gera cobrança PIX de R$ 1000,00 para fatura 1
    const pixCharge = await fiscalPaymentsService.createCharge(tenantAId, invoiceId, {
      method: 'PIX',
    });
    expect(pixCharge.method).toBe('PIX');
    expect(pixCharge.amount).toBe('1000.0000');

    // 1. Webhook com assinatura inválida é rejeitado
    const partialPayload = {
      providerEventId: 'evt_pix_600',
      eventType: 'PAYMENT_CONFIRMED' as const,
      providerTransactionId: 'tx_pix_600',
      providerChargeId: pixCharge.providerChargeId!,
      amount: '600.00',
    };
    const partialRaw = JSON.stringify(partialPayload);
    await expect(
      fiscalPaymentsService.receivePaymentWebhook(tenantAId, partialRaw, 'invalid-sig', partialPayload),
    ).rejects.toThrow(InvalidWebhookSignatureError);

    // 2. Webhook assinado com pagamento parcial R$ 600,00 -> PARTIALLY_PAID
    const sig1 = paymentAdapter.signPayloadForTesting(partialRaw);
    const res1 = await fiscalPaymentsService.receivePaymentWebhook(
      tenantAId,
      partialRaw,
      sig1,
      partialPayload,
    );
    expect(res1.duplicate).toBe(false);
    expect(res1.invoiceStatus).toBe('PARTIALLY_PAID');
    expect(res1.allocation?.allocatedAmount).toBe('600.0000');
    expect(res1.reconciliation?.status).toBe('PARTIAL');

    // 3. Replay duplicado do mesmo webhook -> idempotente (duplicate: true)
    const dupRes = await fiscalPaymentsService.receivePaymentWebhook(
      tenantAId,
      partialRaw,
      sig1,
      partialPayload,
    );
    expect(dupRes.duplicate).toBe(true);

    // 4. Segundo pagamento (Boleto R$ 400,00) quita o saldo -> PAID
    const boletoCharge = await fiscalPaymentsService.createCharge(tenantAId, invoiceId, {
      method: 'BOLETO',
      amount: '400.00',
    });
    const finalPayload = {
      providerEventId: 'evt_bol_400',
      eventType: 'PAYMENT_CONFIRMED' as const,
      providerTransactionId: 'tx_bol_400',
      providerChargeId: boletoCharge.providerChargeId!,
      amount: '400.00',
    };
    const finalRaw = JSON.stringify(finalPayload);
    const sig2 = paymentAdapter.signPayloadForTesting(finalRaw);
    const res2 = await fiscalPaymentsService.receivePaymentWebhook(
      tenantAId,
      finalRaw,
      sig2,
      finalPayload,
    );
    expect(res2.invoiceStatus).toBe('PAID');
    expect(res2.reconciliation?.status).toBe('MATCHED');

    // 5. Pagamento órfão (UNMATCHED) seguido de conciliação manual auditada na fatura 2
    const chargeInv2 = await fiscalPaymentsService.createCharge(tenantAId, secondInvoiceId, {
      method: 'PIX',
    });
    const unmatchedPayload = {
      providerEventId: 'evt_unmatched_1000',
      eventType: 'PAYMENT_RECEIVED' as const,
      providerTransactionId: 'tx_manual_1000',
      amount: '1000.00',
    };
    const unmatchedRaw = JSON.stringify(unmatchedPayload);
    const unmatchedRes = await fiscalPaymentsService.receivePaymentWebhook(
      tenantAId,
      unmatchedRaw,
      paymentAdapter.signPayloadForTesting(unmatchedRaw),
      unmatchedPayload,
    );
    expect(unmatchedRes.payment?.status).toBe('UNMATCHED');
    expect(unmatchedRes.reconciliation?.status).toBe('UNMATCHED');

    // Tentar alocar valor acima do pagamento (1200 > 1000) falha com ALLOCATION_EXCEEDS_PAYMENT_AMOUNT
    await expect(
      fiscalPaymentsService.manualReconcile(tenantAId, unmatchedRes.payment!.id, {
        chargeId: chargeInv2.id,
        allocatedAmount: '1200.00',
        reason: 'Tentativa inválida acima do valor recebido',
      }),
    ).rejects.toThrow(BillingDomainError);

    // Conciliação manual válida quita a fatura 2 e gera registro de auditoria imutável
    const manualRes = await fiscalPaymentsService.manualReconcile(
      tenantAId,
      unmatchedRes.payment!.id,
      {
        chargeId: chargeInv2.id,
        allocatedAmount: '1000.00',
        reason: 'TED/PIX identificado manualmente via extrato bancário',
      },
    );
    expect(manualRes.reconciliation.method).toBe('MANUAL');
    expect(manualRes.invoiceStatus).toBe('PAID');

    const auditCheck = await testPool.query<{ action: string }>(
      `SELECT action FROM audit.audit_records WHERE tenant_id = $1 AND action = 'MANUAL_PAYMENT_RECONCILIATION'`,
      [tenantAId],
    );
    expect(auditCheck.rows).toHaveLength(1);
  });
});
