import type { PoolClient } from 'pg';
import type { TrackingSession } from './tracking-session.entity';
import type {
  PositionSource,
  TrackingContextType,
  TrackingSubjectType,
} from './tracking.types';

export const TRACKING_REPOSITORY_TOKEN = 'TRACKING_REPOSITORY';

export interface PersistedPositionEvent {
  id: string;
  tenantId: string;
  sessionId: string;
  positionId: string;
  subjectType: TrackingSubjectType;
  subjectId: string;
  tripId?: string;
  workServiceId?: string;
  vehicleId?: string;
  recordedAtDevice: Date;
  receivedAtServer: Date;
  latitude: number;
  longitude: number;
  accuracyM?: number;
  speedMps?: number;
  headingDeg?: number;
  operationalContext: string;
  deviceId?: string;
  sequenceNo?: number;
  metadata: Record<string, unknown>;
}

export interface CurrentPositionRecord {
  tenantId: string;
  subjectType: TrackingSubjectType;
  subjectId: string;
  tripId?: string;
  vehicleId?: string;
  recordedAtDevice: Date;
  receivedAtServer: Date;
  latitude: number;
  longitude: number;
  accuracyM?: number;
  speedMps?: number;
  headingDeg?: number;
  source: PositionSource;
}

export interface OperationalContextCheck {
  exists: boolean;
  isActive: boolean;
  status?: string;
  assignedVehicleId?: string;
}

export interface ITrackingRepository {
  checkOperationalContext(
    contextType: TrackingContextType,
    contextId: string,
    client?: PoolClient,
  ): Promise<OperationalContextCheck>;

  saveSession(session: TrackingSession, client?: PoolClient): Promise<void>;

  findSessionById(sessionId: string, client?: PoolClient): Promise<TrackingSession | null>;

  insertPositionEventIdempotent(
    event: PersistedPositionEvent,
    client?: PoolClient,
  ): Promise<boolean>;

  upsertCurrentPosition(record: CurrentPositionRecord, client?: PoolClient): Promise<void>;

  findCurrentPosition(
    subjectType: TrackingSubjectType,
    subjectId: string,
    client?: PoolClient,
  ): Promise<CurrentPositionRecord | null>;

  listSessionTrajectory(
    sessionId: string,
    limit: number,
    client?: PoolClient,
  ): Promise<PersistedPositionEvent[]>;

  findPassengerAuthorizedVehicle(
    employeeId: string,
    requestedVehicleId?: string,
    client?: PoolClient,
  ): Promise<{ authorized: boolean; tripId?: string; vehicleId?: string }>;
}
