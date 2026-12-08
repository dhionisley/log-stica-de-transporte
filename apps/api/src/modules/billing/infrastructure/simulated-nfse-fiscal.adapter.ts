import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type {
  FiscalIssueRequest,
  FiscalIssueResponse,
  FiscalStatusResponse,
  IFiscalProviderPort,
} from '../domain/fiscal-provider.port';

interface StoredFiscalDoc {
  externalReference: string;
  documentNumber: string;
  status: 'AUTHORIZED' | 'CANCELLED';
  issuedAt: Date;
}

/**
 * Adaptador inicial NFS-e desacoplado de regras municipais específicas (BILL-07).
 * Mantém estado determinístico em memória para ambientes dev/teste/piloto inicial.
 */
@Injectable()
export class SimulatedNfseFiscalAdapter implements IFiscalProviderPort {
  readonly providerName = 'SIMULATED_NFSE_V1';
  private readonly issuedByRef = new Map<string, StoredFiscalDoc>();

  async issue(request: FiscalIssueRequest): Promise<FiscalIssueResponse> {
    const existing = this.issuedByRef.get(request.externalReference);
    if (existing) {
      return {
        provider: this.providerName,
        externalReference: existing.externalReference,
        documentNumber: existing.documentNumber,
        status: 'AUTHORIZED',
        issuedAt: existing.issuedAt,
        metadata: { idempotentReplay: true },
      };
    }

    const digest = createHash('sha256')
      .update(`${request.tenantId}:${request.invoiceId}:${request.idempotencyKey}`)
      .digest('hex')
      .slice(0, 10)
      .toUpperCase();
    const docNumber = `NFSE-${digest}`;
    const issuedAt = new Date();

    this.issuedByRef.set(request.externalReference, {
      externalReference: request.externalReference,
      documentNumber: docNumber,
      status: 'AUTHORIZED',
      issuedAt,
    });

    return {
      provider: this.providerName,
      externalReference: request.externalReference,
      documentNumber: docNumber,
      status: 'AUTHORIZED',
      issuedAt,
      metadata: { idempotencyKey: request.idempotencyKey },
    };
  }

  async cancel(externalReference: string): Promise<{ cancelled: boolean }> {
    const existing = this.issuedByRef.get(externalReference);
    if (existing) {
      existing.status = 'CANCELLED';
      return { cancelled: true };
    }
    return { cancelled: false };
  }

  async getStatus(externalReference: string): Promise<FiscalStatusResponse> {
    const existing = this.issuedByRef.get(externalReference);
    if (!existing) {
      return {
        found: false,
        externalReference,
        status: 'NOT_FOUND',
      };
    }
    return {
      found: true,
      externalReference,
      documentNumber: existing.documentNumber,
      status: existing.status,
      issuedAt: existing.issuedAt,
    };
  }
}
