export type BoardingState =
  | 'EXPECTED'
  | 'WAITING_PICKUP'
  | 'DRIVER_CONFIRMED'
  | 'PASSENGER_CONFIRMED'
  | 'OPERATIONALLY_ACCEPTED_PASSENGER_PENDING'
  | 'VALIDATED'
  | 'CONTESTED';

export type DropoffState =
  | 'WAITING_DROPOFF'
  | 'DRIVER_CONFIRMED_DROPOFF'
  | 'PASSENGER_CONFIRMED_DROPOFF'
  | 'VALIDATED_DROPOFF';

export type PickupWaitResult =
  | 'TOLERANCE_RUNNING'
  | 'ELIGIBLE_FOR_NO_SHOW'
  | 'BOARDED'
  | 'NO_SHOW'
  | 'CANCELLED';

export type PassengerCancellationType = 'PASSENGER_REGULAR' | 'ADMIN_EXCEPTION';

export const NO_SHOW_TOLERANCE_SECONDS = 300; // 5 minutos
export const PASSENGER_CANCELLATION_CUTOFF_SECONDS = 1800; // 30 minutos

export class BoardingDomainError extends Error {
  constructor(
    message: string,
    public readonly code = 'BOARDING_DOMAIN_ERROR',
  ) {
    super(message);
    this.name = 'BoardingDomainError';
  }
}
