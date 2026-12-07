import type { PoolClient } from 'pg';
import type { Occurrence } from './occurrence.entity';
import type { EmergencySos } from './emergency-sos.entity';
import type { OccurrenceStatus } from './safety.types';

export const SAFETY_REPOSITORY_TOKEN = 'SAFETY_REPOSITORY';

export interface OccurrenceActionRecord {
  id: string;
  tenantId: string;
  occurrenceId: string;
  actionType: string;
  actorId?: string;
  notes?: string;
  occurredAt: Date;
}

export interface EmergencyPassengerSnapshotRecord {
  tripPassengerId: string;
  employeeId: string;
}

export interface EmergencyActionRecord {
  id: string;
  tenantId: string;
  emergencyId: string;
  actionType: string;
  actorId?: string;
  notes?: string;
  occurredAt: Date;
}

export interface ISafetyRepository {
  saveOccurrence(occurrence: Occurrence, client?: PoolClient): Promise<void>;
  findOccurrenceById(id: string, client?: PoolClient): Promise<Occurrence | null>;
  listOccurrences(status?: OccurrenceStatus, client?: PoolClient): Promise<Occurrence[]>;
  appendOccurrenceAction(action: OccurrenceActionRecord, client?: PoolClient): Promise<void>;
  listOccurrenceActions(occurrenceId: string, client?: PoolClient): Promise<OccurrenceActionRecord[]>;

  findEmergencyByClientEventId(clientEventId: string, client?: PoolClient): Promise<EmergencySos | null>;
  findEmergencyById(id: string, client?: PoolClient): Promise<EmergencySos | null>;
  saveEmergency(emergency: EmergencySos, client?: PoolClient): Promise<void>;
  snapshotOnboardPassengers(
    tenantId: string,
    emergencyId: string,
    tripId: string,
    client?: PoolClient,
  ): Promise<EmergencyPassengerSnapshotRecord[]>;
  listEmergencyPassengerSnapshots(
    emergencyId: string,
    client?: PoolClient,
  ): Promise<EmergencyPassengerSnapshotRecord[]>;
  findActiveDriverForTrip(tripId: string, client?: PoolClient): Promise<string | null>;
  appendEmergencyAction(action: EmergencyActionRecord, client?: PoolClient): Promise<void>;
  listEmergencyActions(emergencyId: string, client?: PoolClient): Promise<EmergencyActionRecord[]>;
}
