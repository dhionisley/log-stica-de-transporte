export type InspectionStatus =
  | 'DUE'
  | 'UNDER_REVIEW'
  | 'VALID'
  | 'VALID_WITH_FINDINGS'
  | 'FAILED_CRITICAL';

export type InspectionItemResult = 'OK' | 'ISSUE' | 'CRITICAL_FAILURE';
export type InspectionItemSeverity = 'NONE' | 'NON_CRITICAL' | 'CRITICAL';

export type HandoverStatus =
  | 'OPEN'
  | 'OUTGOING_RECORDED'
  | 'BOTH_RECORDED'
  | 'COMPLETED'
  | 'COMPLETED_WITH_DIVERGENCE';

export type HandoverRecordType = 'OUTGOING' | 'INCOMING';
export type HandoverDivergenceType =
  | 'ODOMETER_MISMATCH'
  | 'FUEL_LEVEL_MISMATCH'
  | 'NEW_DAMAGE_REPORTED';
export type HandoverDivergenceSeverity = 'LOW' | 'MEDIUM' | 'HIGH';

export interface InspectionItemInput {
  itemCode: string;
  result: InspectionItemResult;
  severity: InspectionItemSeverity;
  notes?: string;
}

export interface HandoverDamageItem {
  area: string;
  description: string;
}

export class FleetOperationsDomainError extends Error {
  constructor(
    message: string,
    public readonly code: string = 'FLEET_OPERATIONS_ERROR',
  ) {
    super(message);
    this.name = 'FleetOperationsDomainError';
  }
}
