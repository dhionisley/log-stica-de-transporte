export type MobilePlatform = 'ANDROID' | 'IOS' | 'WEB_PWA';
export type MobileDeviceStatus = 'ACTIVE' | 'REVOKED';

export type MobileCommandType =
  | 'ConfirmDriverBoarding'
  | 'ConfirmPassengerBoarding'
  | 'ConfirmDriverDropoff'
  | 'ConfirmPassengerDropoff'
  | 'StartPickupWait'
  | 'CloseNoShow'
  | 'CancelPassenger';

export type MobileSyncResultStatus =
  | 'APPLIED'
  | 'ALREADY_APPLIED'
  | 'ACCEPTED_LATE'
  | 'CONFLICT'
  | 'REJECTED';

export interface MobileLocalCommandInput {
  clientEventId: string;
  commandType: MobileCommandType;
  aggregateType: string;
  aggregateId: string;
  knownVersion?: number;
  deviceRecordedAt: Date;
  payload?: Record<string, unknown>;
}

export interface MobileCommandResult {
  clientEventId: string;
  status: MobileSyncResultStatus;
  clockAnomaly: boolean;
  serverVersion?: number;
  errorCode?: string;
  message?: string;
  resolution?: Record<string, unknown>;
}

export interface MobileSyncBatchResponse {
  results: MobileCommandResult[];
  changes: Array<{
    eventId: string;
    eventType: string;
    aggregateType: string;
    aggregateId: string;
    aggregateVersion: number;
    occurredAt: string;
    payload: Record<string, unknown>;
  }>;
  nextServerCursor: string;
  fullResyncRequired: boolean;
  serverTime: string;
}

export interface PolicySnapshots {
  noShowToleranceSeconds: number;
  passengerCancellationCutoffSeconds: number;
}

export interface DriverOperationPackage {
  role: 'DRIVER';
  driverId: string;
  trip: {
    id: string;
    status: string;
    plannedStartAt: string;
    plannedEndAt?: string;
    version: number;
    vehicleId?: string;
  } | null;
  stops: Array<{
    id: string;
    sequenceNo: number;
    stopType: string;
    status: string;
    plannedArrivalAt?: string;
    locationSnapshot: Record<string, unknown>;
  }>;
  passengers: Array<{
    tripPassengerId: string;
    employeeId: string;
    status: string;
    pickupStopId: string;
    dropoffStopId: string;
    boardingState: string;
    dropoffState: string;
  }>;
  policies: PolicySnapshots;
  syncCursor: string;
  generatedAt: string;
}

export interface PassengerOperationPackage {
  role: 'PASSENGER';
  employeeId: string;
  operation: {
    tripId: string;
    tripStatus: string;
    plannedStartAt: string;
    tripPassengerId: string;
    passengerStatus: string;
    pickupStop: {
      id: string;
      sequenceNo: number;
      plannedArrivalAt?: string;
      locationSnapshot: Record<string, unknown>;
    };
    dropoffStop: {
      id: string;
      sequenceNo: number;
      plannedArrivalAt?: string;
      locationSnapshot: Record<string, unknown>;
    };
    boardingState: string;
    dropoffState: string;
    assignedVehicleId?: string;
  } | null;
  policies: PolicySnapshots;
  syncCursor: string;
  generatedAt: string;
}

export class MobileSyncDomainError extends Error {
  constructor(
    message: string,
    public readonly code: string = 'MOBILE_SYNC_ERROR',
  ) {
    super(message);
    this.name = 'MobileSyncDomainError';
  }
}
