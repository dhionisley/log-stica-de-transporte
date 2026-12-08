import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { POSTGRES_POOL } from '../../../common/database/database.module';
import { PostgresOutboxRepository } from '../../outbox/infrastructure/postgres-outbox.repository';
import {
  BillingDomainError,
  type BillableOperationalFact,
  type BillingCycleType,
  type BillingRuleParametersDsl,
  type BillingRuleType,
  type EvaluatedBillingItemDraft,
} from '../domain/billing.types';
import { BillingRule, Contract, ContractVersion } from '../domain/contract.entity';
import { BillingRuleEvaluator } from '../domain/billing-rule-evaluator.service';
import type { RoundingMode } from '../domain/money-decimal.vo';
import {
  CONTRACT_REPOSITORY_TOKEN,
  type IContractRepository,
} from '../domain/contract.repository';

export interface CreateContractDto {
  clientCompanyId: string;
  contractNumber?: string;
  title: string;
}

export interface CreateContractVersionRuleDto {
  ruleCode: string;
  ruleType: BillingRuleType;
  priority?: number;
  parameters: BillingRuleParametersDsl;
}

export interface CreateContractVersionDto {
  validFrom: Date | string;
  validTo?: Date | string;
  billingCycleType?: BillingCycleType;
  currencyCode?: string;
  roundingMode?: RoundingMode;
  rules: CreateContractVersionRuleDto[];
}

export interface ContractResponseDto {
  id: string;
  tenantId: string;
  clientCompanyId: string;
  contractNumber?: string;
  title: string;
  status: string;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface ContractVersionResponseDto {
  id: string;
  tenantId: string;
  contractId: string;
  versionNumber: number;
  validFrom: string;
  validTo?: string;
  billingCycleType: BillingCycleType;
  currencyCode: string;
  roundingMode: RoundingMode;
  status: string;
  rulesSnapshot: Array<ReturnType<BillingRule['toSnapshot']>>;
  rules: Array<{
    id: string;
    ruleCode: string;
    ruleType: BillingRuleType;
    priority: number;
    parameters: BillingRuleParametersDsl;
    status: string;
  }>;
  activatedAt?: string;
  createdAt: string;
}

export class ContractNotFoundError extends Error {
  constructor(id: string) {
    super(`Contract not found: ${id}`);
    this.name = 'ContractNotFoundError';
  }
}

export class ContractVersionNotFoundError extends Error {
  constructor(id: string) {
    super(`Contract version not found: ${id}`);
    this.name = 'ContractVersionNotFoundError';
  }
}

function toUuidOrNull(val?: string | null): string | null {
  if (!val) return null;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val)
    ? val
    : null;
}

@Injectable()
export class ContractManagementService {
  constructor(
    @Inject(POSTGRES_POOL)
    private readonly pool: Pool,
    @Inject(CONTRACT_REPOSITORY_TOKEN)
    private readonly contractRepository: IContractRepository,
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

  async createContract(
    tenantId: string,
    dto: CreateContractDto,
    actorId = 'system',
  ): Promise<ContractResponseDto> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const now = new Date();
      const contract = Contract.create({
        tenantId,
        clientCompanyId: dto.clientCompanyId,
        contractNumber: dto.contractNumber,
        title: dto.title,
        createdBy: toUuidOrNull(actorId) ?? undefined,
        now,
      });

      await this.contractRepository.saveContract(contract, client);

      await this.outboxRepository.append(client, {
        eventId: randomUUID(),
        tenantId,
        aggregateType: 'Contract',
        aggregateId: contract.id,
        aggregateVersion: contract.version,
        schemaVersion: 1,
        occurredAt: now,
        eventType: 'ContractCreated',
        payload: {
          contractId: contract.id,
          clientCompanyId: contract.clientCompanyId,
          contractNumber: contract.contractNumber ?? null,
          title: contract.title,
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
          'CONTRACT_CREATED',
          'Contract',
          contract.id,
          JSON.stringify({
            clientCompanyId: contract.clientCompanyId,
            contractNumber: contract.contractNumber ?? null,
            title: contract.title,
            status: contract.status,
          }),
        ],
      );

      return this.toContractDto(contract);
    });
  }

  async createContractVersion(
    tenantId: string,
    contractId: string,
    dto: CreateContractVersionDto,
    actorId = 'system',
  ): Promise<ContractVersionResponseDto> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const contract = await this.contractRepository.findContractById(contractId, client);
      if (!contract) {
        throw new ContractNotFoundError(contractId);
      }

      const now = new Date();
      const nextVersionNo = await this.contractRepository.getNextVersionNumber(contractId, client);
      const version = ContractVersion.create({
        tenantId,
        contractId: contract.id,
        versionNumber: nextVersionNo,
        validFrom: new Date(dto.validFrom),
        validTo: dto.validTo ? new Date(dto.validTo) : undefined,
        billingCycleType: dto.billingCycleType,
        currencyCode: dto.currencyCode,
        roundingMode: dto.roundingMode,
        createdBy: toUuidOrNull(actorId) ?? undefined,
        now,
      });

      for (const rDto of dto.rules) {
        const rule = BillingRule.create({
          tenantId,
          contractVersionId: version.id,
          ruleCode: rDto.ruleCode,
          ruleType: rDto.ruleType,
          priority: rDto.priority,
          parameters: rDto.parameters,
          now,
        });
        version.addRule(rule, now);
      }

      await this.contractRepository.saveContractVersion(version, client);
      await this.contractRepository.saveBillingRules(version.billingRules, client);

      await this.outboxRepository.append(client, {
        eventId: randomUUID(),
        tenantId,
        aggregateType: 'ContractVersion',
        aggregateId: version.id,
        aggregateVersion: version.versionNumber,
        schemaVersion: 1,
        occurredAt: now,
        eventType: 'ContractVersionCreated',
        payload: {
          contractId: contract.id,
          contractVersionId: version.id,
          versionNumber: version.versionNumber,
          validFrom: version.validFrom.toISOString(),
          rulesCount: version.billingRules.length,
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
          'CONTRACT_VERSION_CREATED',
          'ContractVersion',
          version.id,
          JSON.stringify({
            contractId: contract.id,
            versionNumber: version.versionNumber,
            validFrom: version.validFrom.toISOString(),
            rulesCount: version.billingRules.length,
          }),
        ],
      );

      return this.toVersionDto(version);
    });
  }

  /**
   * Valida ausência de ambiguidade, congela `rulesSnapshot` e ativa a versão.
   * Versões anteriores ativas têm sua janela encerrada em `newVersion.validFrom`,
   * preservando integralmente o faturamento histórico (Seção 3 de billing.md).
   */
  async activateContractVersion(
    tenantId: string,
    contractId: string,
    versionId: string,
    actorId = 'system',
  ): Promise<ContractVersionResponseDto> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const contract = await this.contractRepository.findContractById(contractId, client);
      if (!contract) {
        throw new ContractNotFoundError(contractId);
      }

      const version = await this.contractRepository.findContractVersionById(versionId, client);
      if (!version || version.contractId !== contract.id) {
        throw new ContractVersionNotFoundError(versionId);
      }

      const now = new Date();
      version.activate(toUuidOrNull(actorId) ?? undefined, now);

      // Fecha janela de versões ativas anteriores em validFrom da nova versão sem alterar o passado
      const existingVersions = await this.contractRepository.listContractVersions(
        contract.id,
        client,
      );
      for (const prev of existingVersions) {
        if (prev.id !== version.id && prev.status === 'ACTIVE') {
          prev.closeEffectiveWindowAt(version.validFrom, now);
          await this.contractRepository.saveContractVersion(prev, client);
        }
      }

      await this.contractRepository.saveContractVersion(version, client);

      if (contract.status === 'DRAFT') {
        contract.markActive(now);
        await this.contractRepository.saveContract(contract, client);
      }

      await this.outboxRepository.append(client, {
        eventId: randomUUID(),
        tenantId,
        aggregateType: 'ContractVersion',
        aggregateId: version.id,
        aggregateVersion: version.versionNumber,
        schemaVersion: 1,
        occurredAt: now,
        eventType: 'ContractVersionActivated',
        payload: {
          contractId: contract.id,
          contractVersionId: version.id,
          versionNumber: version.versionNumber,
          validFrom: version.validFrom.toISOString(),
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
          'CONTRACT_VERSION_ACTIVATED',
          'ContractVersion',
          version.id,
          JSON.stringify({
            contractId: contract.id,
            versionNumber: version.versionNumber,
            validFrom: version.validFrom.toISOString(),
            status: version.status,
          }),
        ],
      );

      return this.toVersionDto(version);
    });
  }

  async resolveEffectiveVersion(
    tenantId: string,
    contractId: string,
    atDate: Date,
  ): Promise<ContractVersionResponseDto | null> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const version = await this.contractRepository.findEffectiveVersion(
        contractId,
        atDate,
        client,
      );
      return version ? this.toVersionDto(version) : null;
    });
  }

  async simulateBillingFact(
    tenantId: string,
    contractId: string,
    fact: BillableOperationalFact,
  ): Promise<{
    contractVersionId: string;
    versionNumber: number;
    items: EvaluatedBillingItemDraft[];
  }> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const version = await this.contractRepository.findEffectiveVersion(
        contractId,
        fact.occurredAt,
        client,
      );
      if (!version) {
        throw new BillingDomainError(
          'NO_EFFECTIVE_CONTRACT_VERSION',
          `No active contract version effective for contract ${contractId} at ${fact.occurredAt.toISOString()}`,
        );
      }

      const items = BillingRuleEvaluator.evaluateFact(version, fact);
      return {
        contractVersionId: version.id,
        versionNumber: version.versionNumber,
        items,
      };
    });
  }

  async listContracts(
    tenantId: string,
    filter?: { clientCompanyId?: string; status?: string },
  ): Promise<ContractResponseDto[]> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const contracts = await this.contractRepository.listContracts(filter, client);
      return contracts.map((c) => this.toContractDto(c));
    });
  }

  private toContractDto(c: Contract): ContractResponseDto {
    return {
      id: c.id,
      tenantId: c.tenantId,
      clientCompanyId: c.clientCompanyId,
      contractNumber: c.contractNumber,
      title: c.title,
      status: c.status,
      version: c.version,
      createdAt: c.createdAt.toISOString(),
      updatedAt: c.updatedAt.toISOString(),
    };
  }

  private toVersionDto(v: ContractVersion): ContractVersionResponseDto {
    return {
      id: v.id,
      tenantId: v.tenantId,
      contractId: v.contractId,
      versionNumber: v.versionNumber,
      validFrom: v.validFrom.toISOString(),
      validTo: v.validTo?.toISOString(),
      billingCycleType: v.billingCycleType,
      currencyCode: v.currencyCode,
      roundingMode: v.roundingMode,
      status: v.status,
      rulesSnapshot: v.rulesSnapshot,
      rules: v.billingRules.map((r) => ({
        id: r.id,
        ruleCode: r.ruleCode,
        ruleType: r.ruleType,
        priority: r.priority,
        parameters: r.parameters,
        status: r.status,
      })),
      activatedAt: v.activatedAt?.toISOString(),
      createdAt: v.createdAt.toISOString(),
    };
  }
}
