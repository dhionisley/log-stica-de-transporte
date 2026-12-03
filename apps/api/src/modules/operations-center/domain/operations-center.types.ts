export type OperationalAlertType =
  | 'ROUTE_DELAY'
  | 'NO_SHOW'
  | 'UNEXPECTED_STOP'
  | 'SIGNAL_LOST'
  | 'BOARDING_CONTESTED'
  | 'GEOFENCE_EXIT';

export type OperationalAlertSeverity = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

export type OperationalAlertStatus = 'OPEN' | 'ACKNOWLEDGED' | 'RESOLVED';

export type RealtimeActorRole = 'OPERATOR' | 'ADMIN' | 'DRIVER' | 'PASSENGER';

export type RealtimeChannelKind =
  | 'OPERATIONS_OVERVIEW'
  | 'TRIP'
  | 'VEHICLE'
  | 'USER_SELF'
  | 'EMERGENCY';

export interface ParsedRealtimeChannel {
  raw: string;
  kind: RealtimeChannelKind;
  resourceId?: string;
}

export interface RealtimeEventEnvelope<T = Record<string, unknown>> {
  type: string;
  event_id: string;
  occurred_at: string;
  resource: {
    type: string;
    id: string;
    version: number;
  };
  data: T;
}

export class OperationsCenterDomainError extends Error {
  constructor(
    message: string,
    public readonly code: string = 'OPERATIONS_CENTER_ERROR',
  ) {
    super(message);
    this.name = 'OperationsCenterDomainError';
  }
}
