import type { PoolClient } from 'pg';
import type { WorkService } from './work-service.entity';
import type { GeofenceEscalationPolicyConfig } from './service-geofence.policy';
import type {
  GeofenceEscalationLevel,
  GeofenceEventType,
} from './work-service.types';

export const SERVICE_GEOFENCE_REPOSITORY_TOKEN = 'SERVICE_GEOFENCE_REPOSITORY';

export interface ServiceGeofenceEventRecord {
  id: string;
  tenantId: string;
  workServiceId: string;
  employeeId: string;
  eventType: GeofenceEventType;
  recordedAtDevice: Date;
  receivedAtServer: Date;
  latitude: number;
  longitude: number;
  accuracyM?: number;
  transportDelayEvidenceTripId?: string;
  escalationLevel: GeofenceEscalationLevel;
  blameAssigned: false;
  reason?: string;
  metadata: Record<string, unknown>;
}

export interface ServiceAttendanceRecord {
  id: string;
  tenantId: string;
  workServiceId: string;
  startedAtDevice?: Date;
  startedAtServer?: Date;
  completedAtDevice?: Date;
  completedAtServer?: Date;
  startLat?: number;
  startLng?: number;
  completionLat?: number;
  completionLng?: number;
  transportDelayEvidenceTripId?: string;
  adminExceptionReason?: string;
  status: 'ACTIVE' | 'COMPLETED' | 'ADMIN_COMPLETED';
}

export interface IServiceGeofenceRepository {
  findWorkServiceWithGeofence(
    workServiceId: string,
    client?: PoolClient,
  ): Promise<WorkService | null>;

  updateWorkServiceExecution(service: WorkService, client?: PoolClient): Promise<void>;

  isPointInsideServiceLocation(
    locationId: string,
    latitude: number,
    longitude: number,
    client?: PoolClient,
  ): Promise<boolean>;

  upsertAttendance(record: ServiceAttendanceRecord, client?: PoolClient): Promise<void>;

  appendGeofenceEvent(event: ServiceGeofenceEventRecord, client?: PoolClient): Promise<void>;

  listGeofenceEvents(
    workServiceId: string,
    client?: PoolClient,
  ): Promise<ServiceGeofenceEventRecord[]>;

  findEscalationPolicy(
    clientCompanyId: string,
    client?: PoolClient,
  ): Promise<GeofenceEscalationPolicyConfig | null>;

  upsertEscalationPolicy(
    tenantId: string,
    clientCompanyId: string,
    policy: GeofenceEscalationPolicyConfig,
    now: Date,
    client?: PoolClient,
  ): Promise<GeofenceEscalationPolicyConfig>;
}
