export type TransportRequestStatus =
  | 'DRAFT'
  | 'SUBMITTED'
  | 'CONFIRMED'
  | 'REJECTED'
  | 'CANCELLED';

export interface RequestedPassengerInput {
  employeeId: string;
  pickupLocationId?: string;
  destinationLocationId?: string;
  specialRequirements?: Record<string, unknown>;
}

export interface RequestedPassengerRecord {
  id: string;
  tenantId: string;
  requestVersionId: string;
  employeeId: string;
  pickupLocationId?: string;
  destinationLocationId?: string;
  specialRequirements: Record<string, unknown>;
  createdAt: Date;
}

export interface RequestVersionChangeRecord {
  id: string;
  tenantId: string;
  requestVersionId: string;
  fieldPath: string;
  oldValue: unknown;
  newValue: unknown;
  createdAt: Date;
}

export class TransportRequestDomainError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TransportRequestDomainError';
  }
}

export class StaleTransportRequestVersionError extends Error {
  public readonly code = 'STALE_REQUEST_VERSION';

  constructor(
    public readonly requestId: string,
    public readonly expectedVersionNo: number,
    public readonly currentVersionNo: number,
  ) {
    super(
      `Review invalidated: request ${requestId} is at version ${currentVersionNo}, expected version ${expectedVersionNo}`,
    );
    this.name = 'StaleTransportRequestVersionError';
  }
}
