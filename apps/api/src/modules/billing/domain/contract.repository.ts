import type { PoolClient } from 'pg';
import type { BillingRule, Contract, ContractVersion } from './contract.entity';

export interface IContractRepository {
  saveContract(contract: Contract, client?: PoolClient): Promise<void>;
  findContractById(id: string, client?: PoolClient): Promise<Contract | null>;
  listContracts(
    filter?: { clientCompanyId?: string; status?: string },
    client?: PoolClient,
  ): Promise<Contract[]>;

  getNextVersionNumber(contractId: string, client?: PoolClient): Promise<number>;
  saveContractVersion(version: ContractVersion, client?: PoolClient): Promise<void>;
  saveBillingRules(rules: BillingRule[], client?: PoolClient): Promise<void>;
  findContractVersionById(id: string, client?: PoolClient): Promise<ContractVersion | null>;
  listContractVersions(contractId: string, client?: PoolClient): Promise<ContractVersion[]>;
  findEffectiveVersion(
    contractId: string,
    atDate: Date,
    client?: PoolClient,
  ): Promise<ContractVersion | null>;
}

export const CONTRACT_REPOSITORY_TOKEN = Symbol('IContractRepository');
