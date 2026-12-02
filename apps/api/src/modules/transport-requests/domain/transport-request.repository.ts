import type { PoolClient } from 'pg';
import type { TransportRequest } from './transport-request.entity';
import type { TransportRequestVersion } from './transport-request-version.entity';
import type {
  RequestVersionChangeRecord,
  TransportRequestStatus,
} from './transport-request.types';

export interface ListTransportRequestsFilter {
  clientCompanyId?: string;
  status?: TransportRequestStatus;
  limit?: number;
  offset?: number;
}

export interface ITransportRequestRepository {
  saveRequest(request: TransportRequest, client?: PoolClient): Promise<void>;
  saveVersion(version: TransportRequestVersion, client?: PoolClient): Promise<void>;
  findById(
    id: string,
    scopedClientCompanyId?: string,
    client?: PoolClient,
  ): Promise<TransportRequest | null>;
  list(
    filter?: ListTransportRequestsFilter,
    client?: PoolClient,
  ): Promise<{ items: TransportRequest[]; total: number }>;
  findVersion(
    requestId: string,
    versionNo: number,
    client?: PoolClient,
  ): Promise<TransportRequestVersion | null>;
  listVersions(
    requestId: string,
    client?: PoolClient,
  ): Promise<TransportRequestVersion[]>;
  listVersionChanges(
    requestVersionId: string,
    client?: PoolClient,
  ): Promise<RequestVersionChangeRecord[]>;
}

export const TRANSPORT_REQUEST_REPOSITORY_TOKEN = Symbol('ITransportRequestRepository');
