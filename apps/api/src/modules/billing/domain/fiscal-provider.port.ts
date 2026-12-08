export interface FiscalIssueRequest {
  tenantId: string;
  invoiceId: string;
  idempotencyKey: string;
  externalReference: string;
  totalAmount: string;
  currencyCode: string;
  invoiceNumber?: string;
}

export interface FiscalIssueResponse {
  provider: string;
  externalReference: string;
  documentNumber: string;
  status: 'AUTHORIZED' | 'REJECTED';
  issuedAt: Date;
  metadata?: Record<string, unknown>;
}

export interface FiscalStatusResponse {
  found: boolean;
  externalReference: string;
  documentNumber?: string;
  status: 'AUTHORIZED' | 'PENDING' | 'CANCELLED' | 'REJECTED' | 'NOT_FOUND';
  issuedAt?: Date;
}

export class FiscalProviderTimeoutError extends Error {
  public readonly code = 'FISCAL_PROVIDER_TIMEOUT';

  constructor(message = 'Fiscal provider timed out during issuance') {
    super(message);
    this.name = 'FiscalProviderTimeoutError';
  }
}

/**
 * BILL-07: Abstração do provedor fiscal NFS-e.
 * O core nunca conhece payloads municipais específicos.
 */
export interface IFiscalProviderPort {
  readonly providerName: string;
  issue(request: FiscalIssueRequest): Promise<FiscalIssueResponse>;
  cancel(externalReference: string, reason: string): Promise<{ cancelled: boolean }>;
  getStatus(externalReference: string): Promise<FiscalStatusResponse>;
}

export const FISCAL_PROVIDER_PORT_TOKEN = Symbol('IFiscalProviderPort');
