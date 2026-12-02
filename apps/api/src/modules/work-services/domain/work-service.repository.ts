import type { PoolClient } from 'pg';
import type { WorkService } from './work-service.entity';
import type { ServiceAcceptance } from './service-acceptance.entity';
import type { WithdrawalRequest } from './withdrawal-request.entity';
import type { WorkServiceStatus } from './work-service.types';

export interface ListWorkServicesFilter {
  clientCompanyId?: string;
  employeeId?: string;
  locationId?: string;
  status?: WorkServiceStatus;
  fromDate?: Date;
  toDate?: Date;
  limit?: number;
  offset?: number;
}

export interface IWorkServiceRepository {
  save(service: WorkService, client?: PoolClient): Promise<void>;
  findById(id: string, scopedClientCompanyId?: string, client?: PoolClient): Promise<WorkService | null>;
  list(
    filter?: ListWorkServicesFilter,
    client?: PoolClient,
  ): Promise<{ items: WorkService[]; total: number }>;
  listActiveByEmployeeInWindow(
    employeeId: string,
    windowStart: Date,
    windowEnd: Date,
    client?: PoolClient,
  ): Promise<WorkService[]>;

  saveAcceptance(acceptance: ServiceAcceptance, client?: PoolClient): Promise<void>;
  listAcceptances(workServiceId: string, client?: PoolClient): Promise<ServiceAcceptance[]>;

  saveWithdrawalRequest(request: WithdrawalRequest, client?: PoolClient): Promise<void>;
  findWithdrawalRequestById(id: string, client?: PoolClient): Promise<WithdrawalRequest | null>;
  listWithdrawalRequests(workServiceId: string, client?: PoolClient): Promise<WithdrawalRequest[]>;
}

export const WORK_SERVICE_REPOSITORY_TOKEN = Symbol('IWorkServiceRepository');
