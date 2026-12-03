export type WorkServiceStatus =
  | 'OFFERED'
  | 'ACCEPTED'
  | 'READY_TO_START'
  | 'ACTIVE'
  | 'REFUSED'
  | 'EXPIRED'
  | 'WITHDRAWAL_REQUESTED'
  | 'CANCELLED'
  | 'COMPLETED';

export type GeofenceState = 'UNKNOWN' | 'INSIDE_GEOFENCE' | 'OUTSIDE_GEOFENCE';

export type GeofenceEventType =
  | 'START_VALIDATED'
  | 'ENTER'
  | 'EXIT'
  | 'RETURN'
  | 'COMPLETE_VALIDATED';

export type GeofenceEscalationLevel = 'NONE' | 'NOTIFY_SUPERVISOR' | 'ESCALATE_CLIENT';

export type AcceptanceDecision = 'ACCEPT' | 'REFUSE';

export type AcceptanceSource = 'MOBILE_APP' | 'WEB' | 'ADMIN_OVERRIDE';

export type WithdrawalStatus = 'PENDING' | 'APPROVED' | 'REJECTED';

export class WorkServiceDomainError extends Error {
  constructor(
    message: string,
    public readonly code: string = 'WORK_SERVICE_DOMAIN_ERROR',
  ) {
    super(message);
    this.name = 'WorkServiceDomainError';
  }
}
