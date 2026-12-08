import type { RoundingMode } from './money-decimal.vo';

export type ContractStatus = 'DRAFT' | 'ACTIVE' | 'SUSPENDED' | 'TERMINATED';
export type ContractVersionStatus = 'DRAFT' | 'ACTIVE' | 'SUPERSEDED' | 'EXPIRED';
export type BillingCycleType = 'WEEKLY' | 'BIWEEKLY' | 'MONTHLY' | 'CUSTOM';
export type BillingRuleType =
  | 'PER_PASSENGER'
  | 'PER_TRIP'
  | 'PER_KM'
  | 'PER_VEHICLE_DAY'
  | 'PER_TIME'
  | 'FIXED'
  | 'COMPOSITE';

export type BillingRuleStatus = 'ACTIVE' | 'INACTIVE';
export type DistanceSource = 'PLANNED' | 'ACTUAL';

export interface BillingRuleConditions {
  vehicleCategories?: string[];
  distanceSource?: DistanceSource;
  includedKm?: string;
}

export interface SimpleRuleComponentDsl {
  componentCode: string;
  ruleType: Exclude<BillingRuleType, 'COMPOSITE'>;
  unitPrice: string;
  conditions?: BillingRuleConditions;
  description?: string;
}

export interface BillingRuleParametersDsl {
  unitPrice?: string;
  conditions?: BillingRuleConditions;
  components?: SimpleRuleComponentDsl[];
  description?: string;
}

export class BillingDomainError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'BillingDomainError';
  }
}

export interface BillableOperationalFact {
  sourceType: 'TRIP' | 'VEHICLE_DAY' | 'FIXED_PERIOD';
  sourceId: string;
  occurredAt: Date;
  clientCompanyId: string;
  vehicleCategory?: string;
  transportedPassengers: number;
  plannedDistanceKm: string;
  actualDistanceKm?: string;
  durationMinutes: number;
  vehicleDays?: number;
  metadata?: Record<string, unknown>;
}

export interface EvaluatedComponentBreakdown {
  componentCode: string;
  ruleType: Exclude<BillingRuleType, 'COMPOSITE'>;
  unit: string;
  quantity: string;
  unitPrice: string;
  unroundedIntermediate: string;
  roundingMode: RoundingMode;
  amount: string;
  distanceSource?: DistanceSource;
  includedKm?: string;
}

export interface EvaluatedBillingItemDraft {
  sourceType: string;
  sourceId: string;
  contractVersionId: string;
  contractVersionNumber: number;
  billingRuleId: string;
  ruleCode: string;
  ruleType: BillingRuleType;
  description: string;
  quantity: string;
  unit: string;
  unitPrice: string | null;
  amount: string;
  currencyCode: string;
  calculationSnapshot: {
    factSnapshot: {
      sourceType: string;
      sourceId: string;
      occurredAt: string;
      clientCompanyId: string;
      vehicleCategory?: string;
      transportedPassengers: number;
      plannedDistanceKm: string;
      actualDistanceKm?: string;
      durationMinutes: number;
      vehicleDays?: number;
    };
    contractVersionId: string;
    contractVersionNumber: number;
    billingRuleId: string;
    ruleCode: string;
    ruleType: BillingRuleType;
    roundingMode: RoundingMode;
    components: EvaluatedComponentBreakdown[];
    totalAmount: string;
  };
}
