export type WorkServiceStatus =
  | 'OFFERED'
  | 'ACCEPTED'
  | 'REFUSED'
  | 'EXPIRED'
  | 'CANCELLED'
  | 'COMPLETED';

export type AcceptanceDecision = 'ACCEPT' | 'REFUSE';

export type AcceptanceSource = 'MOBILE_APP' | 'WEB' | 'ADMIN_OVERRIDE';

export type WithdrawalStatus = 'PENDING' | 'APPROVED' | 'REJECTED';

export class WorkServiceDomainError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WorkServiceDomainError';
  }
}
