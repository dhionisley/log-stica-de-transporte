import { Inject, Injectable } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { POSTGRES_POOL } from '../../../common/database/database.module';
import type { IContractRepository } from '../domain/contract.repository';
import { BillingRule, Contract, ContractVersion } from '../domain/contract.entity';
import type {
  BillingCycleType,
  BillingRuleParametersDsl,
  BillingRuleStatus,
  BillingRuleType,
  ContractStatus,
  ContractVersionStatus,
} from '../domain/billing.types';
import type { RoundingMode } from '../domain/money-decimal.vo';

interface ContractRow {
  id: string;
  tenant_id: string;
  client_company_id: string;
  contract_number: string | null;
  title: string;
  status: ContractStatus;
  version: string | number;
  created_by: string | null;
  created_at: Date;
  updated_at: Date;
}

interface ContractVersionRow {
  id: string;
  tenant_id: string;
  contract_id: string;
  version_number: number;
  valid_from: Date;
  valid_to: Date | null;
  billing_cycle_type: BillingCycleType;
  currency_code: string;
  rounding_mode: RoundingMode;
  status: ContractVersionStatus;
  rules_snapshot: Array<ReturnType<BillingRule['toSnapshot']>> | string;
  created_by: string | null;
  activated_by: string | null;
  activated_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

interface BillingRuleRow {
  id: string;
  tenant_id: string;
  contract_version_id: string;
  rule_code: string;
  rule_type: BillingRuleType;
  priority: number;
  parameters: BillingRuleParametersDsl | string;
  status: BillingRuleStatus;
  created_at: Date;
  updated_at: Date;
}

@Injectable()
export class PostgresContractRepository implements IContractRepository {
  constructor(@Inject(POSTGRES_POOL) private readonly pool: Pool) {}

  private exec(client?: PoolClient): Pool | PoolClient {
    return client ?? this.pool;
  }

  private mapContract(row: ContractRow): Contract {
    return Contract.reconstitute({
      id: row.id,
      tenantId: row.tenant_id,
      clientCompanyId: row.client_company_id,
      contractNumber: row.contract_number ?? undefined,
      title: row.title,
      status: row.status,
      version: Number(row.version),
      createdBy: row.created_by ?? undefined,
      createdAt: new Date(row.created_at),
      updatedAt: new Date(row.updated_at),
    });
  }

  private mapRule(row: BillingRuleRow): BillingRule {
    return BillingRule.reconstitute({
      id: row.id,
      tenantId: row.tenant_id,
      contractVersionId: row.contract_version_id,
      ruleCode: row.rule_code,
      ruleType: row.rule_type,
      priority: Number(row.priority),
      parameters:
        typeof row.parameters === 'string'
          ? (JSON.parse(row.parameters) as BillingRuleParametersDsl)
          : row.parameters,
      status: row.status,
      createdAt: new Date(row.created_at),
      updatedAt: new Date(row.updated_at),
    });
  }

  private mapVersion(row: ContractVersionRow, rules: BillingRule[]): ContractVersion {
    const snapshot =
      typeof row.rules_snapshot === 'string'
        ? (JSON.parse(row.rules_snapshot) as Array<ReturnType<BillingRule['toSnapshot']>>)
        : (row.rules_snapshot ?? []);
    return ContractVersion.reconstitute(
      {
        id: row.id,
        tenantId: row.tenant_id,
        contractId: row.contract_id,
        versionNumber: Number(row.version_number),
        validFrom: new Date(row.valid_from),
        validTo: row.valid_to ? new Date(row.valid_to) : undefined,
        billingCycleType: row.billing_cycle_type,
        currencyCode: row.currency_code,
        roundingMode: row.rounding_mode,
        status: row.status,
        rulesSnapshot: snapshot,
        createdBy: row.created_by ?? undefined,
        activatedBy: row.activated_by ?? undefined,
        activatedAt: row.activated_at ? new Date(row.activated_at) : undefined,
        createdAt: new Date(row.created_at),
        updatedAt: new Date(row.updated_at),
      },
      rules,
    );
  }

  async saveContract(contract: Contract, client?: PoolClient): Promise<void> {
    await this.exec(client).query(
      `INSERT INTO crm.contracts (
         id, tenant_id, client_company_id, contract_number, title,
         status, version, created_by, created_at, updated_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
       ON CONFLICT (id) DO UPDATE SET
         status = EXCLUDED.status,
         title = EXCLUDED.title,
         version = crm.contracts.version + 1,
         updated_at = EXCLUDED.updated_at`,
      [
        contract.id,
        contract.tenantId,
        contract.clientCompanyId,
        contract.contractNumber ?? null,
        contract.title,
        contract.status,
        contract.version,
        contract.createdBy ?? null,
        contract.createdAt,
        contract.updatedAt,
      ],
    );
  }

  async findContractById(id: string, client?: PoolClient): Promise<Contract | null> {
    const res = await this.exec(client).query<ContractRow>(
      `SELECT * FROM crm.contracts WHERE id = $1`,
      [id],
    );
    return res.rows[0] ? this.mapContract(res.rows[0]) : null;
  }

  async listContracts(
    filter?: { clientCompanyId?: string; status?: string },
    client?: PoolClient,
  ): Promise<Contract[]> {
    const conditions: string[] = [];
    const params: unknown[] = [];
    if (filter?.clientCompanyId) {
      params.push(filter.clientCompanyId);
      conditions.push(`client_company_id = $${params.length}`);
    }
    if (filter?.status) {
      params.push(filter.status);
      conditions.push(`status = $${params.length}`);
    }
    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const res = await this.exec(client).query<ContractRow>(
      `SELECT * FROM crm.contracts ${where} ORDER BY created_at DESC`,
      params,
    );
    return res.rows.map((r) => this.mapContract(r));
  }

  async getNextVersionNumber(contractId: string, client?: PoolClient): Promise<number> {
    const res = await this.exec(client).query<{ max_ver: string | null }>(
      `SELECT MAX(version_number)::text AS max_ver FROM crm.contract_versions WHERE contract_id = $1`,
      [contractId],
    );
    const maxVer = res.rows[0]?.max_ver ? Number(res.rows[0].max_ver) : 0;
    return maxVer + 1;
  }

  async saveContractVersion(version: ContractVersion, client?: PoolClient): Promise<void> {
    await this.exec(client).query(
      `INSERT INTO crm.contract_versions (
         id, tenant_id, contract_id, version_number, valid_from, valid_to,
         billing_cycle_type, currency_code, rounding_mode, status,
         rules_snapshot, created_by, activated_by, activated_at, created_at, updated_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12,$13,$14,$15,$16)
       ON CONFLICT (id) DO UPDATE SET
         valid_to = EXCLUDED.valid_to,
         status = EXCLUDED.status,
         rules_snapshot = EXCLUDED.rules_snapshot,
         activated_by = EXCLUDED.activated_by,
         activated_at = EXCLUDED.activated_at,
         updated_at = EXCLUDED.updated_at`,
      [
        version.id,
        version.tenantId,
        version.contractId,
        version.versionNumber,
        version.validFrom,
        version.validTo ?? null,
        version.billingCycleType,
        version.currencyCode,
        version.roundingMode,
        version.status,
        JSON.stringify(version.rulesSnapshot),
        version.createdBy ?? null,
        version.activatedBy ?? null,
        version.activatedAt ?? null,
        version.createdAt,
        version.updatedAt,
      ],
    );
  }

  async saveBillingRules(rules: BillingRule[], client?: PoolClient): Promise<void> {
    const runner = this.exec(client);
    for (const rule of rules) {
      await runner.query(
        `INSERT INTO crm.billing_rules (
           id, tenant_id, contract_version_id, rule_code, rule_type,
           priority, parameters, status, created_at, updated_at
         ) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10)
         ON CONFLICT (id) DO UPDATE SET
           status = EXCLUDED.status,
           updated_at = EXCLUDED.updated_at`,
        [
          rule.id,
          rule.tenantId,
          rule.contractVersionId,
          rule.ruleCode,
          rule.ruleType,
          rule.priority,
          JSON.stringify(rule.parameters),
          rule.status,
          rule.createdAt,
          rule.updatedAt,
        ],
      );
    }
  }

  private async loadRulesForVersion(
    versionId: string,
    client?: PoolClient,
  ): Promise<BillingRule[]> {
    const res = await this.exec(client).query<BillingRuleRow>(
      `SELECT * FROM crm.billing_rules
       WHERE contract_version_id = $1
       ORDER BY priority ASC, rule_code ASC`,
      [versionId],
    );
    return res.rows.map((r) => this.mapRule(r));
  }

  async findContractVersionById(
    id: string,
    client?: PoolClient,
  ): Promise<ContractVersion | null> {
    const res = await this.exec(client).query<ContractVersionRow>(
      `SELECT * FROM crm.contract_versions WHERE id = $1`,
      [id],
    );
    if (!res.rows[0]) return null;
    const rules = await this.loadRulesForVersion(res.rows[0].id, client);
    return this.mapVersion(res.rows[0], rules);
  }

  async listContractVersions(
    contractId: string,
    client?: PoolClient,
  ): Promise<ContractVersion[]> {
    const res = await this.exec(client).query<ContractVersionRow>(
      `SELECT * FROM crm.contract_versions
       WHERE contract_id = $1
       ORDER BY version_number ASC`,
      [contractId],
    );
    const out: ContractVersion[] = [];
    for (const row of res.rows) {
      const rules = await this.loadRulesForVersion(row.id, client);
      out.push(this.mapVersion(row, rules));
    }
    return out;
  }

  async findEffectiveVersion(
    contractId: string,
    atDate: Date,
    client?: PoolClient,
  ): Promise<ContractVersion | null> {
    const res = await this.exec(client).query<ContractVersionRow>(
      `SELECT * FROM crm.contract_versions
       WHERE contract_id = $1
         AND status = 'ACTIVE'
         AND valid_from <= $2
         AND (valid_to IS NULL OR valid_to > $2)
       ORDER BY valid_from DESC, version_number DESC
       LIMIT 1`,
      [contractId, atDate],
    );
    if (!res.rows[0]) return null;
    const rules = await this.loadRulesForVersion(res.rows[0].id, client);
    return this.mapVersion(res.rows[0], rules);
  }
}
