export type OccurrenceCategory =
  | 'MECHANICAL_BREAKDOWN'
  | 'TRAFFIC_DELAY'
  | 'ACCIDENT'
  | 'PASSENGER_INCIDENT'
  | 'ROUTE_DEVIATION'
  | 'SECURITY'
  | 'OTHER';

export type OccurrenceSeverity = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

export type OccurrenceStatus = 'OPEN' | 'IN_ANALYSIS' | 'RESOLVED' | 'CLOSED';

export type EmergencyInitiatorType = 'DRIVER' | 'PASSENGER' | 'OPERATOR';

export type EmergencyStatus = 'ACTIVE' | 'HANDLING' | 'RESOLVED' | 'CLOSED';

export class SafetyDomainError extends Error {
  constructor(
    message: string,
    public readonly code: string = 'SAFETY_DOMAIN_ERROR',
  ) {
    super(message);
    this.name = 'SafetyDomainError';
  }
}
