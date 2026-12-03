export type TrackingSubjectType = 'VEHICLE' | 'DRIVER' | 'EMPLOYEE';
export type TrackingContextType = 'TRIP' | 'WORK_SERVICE';
export type TrackingSessionStatus = 'ACTIVE' | 'CLOSED';
export type PositionSource = 'MOBILE_DRIVER' | 'MOBILE_EMPLOYEE' | 'TELEMETRY_DEVICE';

export interface TrackingCoordinate {
  latitude: number;
  longitude: number;
}

export interface IngestPositionItemInput {
  positionId: string;
  recordedAtDevice: Date;
  latitude: number;
  longitude: number;
  accuracyM?: number;
  speedMps?: number;
  headingDeg?: number;
  deviceId?: string;
  sequenceNo?: number;
  metadata?: Record<string, unknown>;
}

export class TrackingDomainError extends Error {
  constructor(
    message: string,
    public readonly code: string = 'TRACKING_DOMAIN_ERROR',
  ) {
    super(message);
    this.name = 'TrackingDomainError';
  }
}
