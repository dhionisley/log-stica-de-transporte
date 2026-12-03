import type { PoolClient } from 'pg';
import type { OperationalAlert } from './operational-alert.entity';
import type { OperationalAlertStatus } from './operations-center.types';

export const OPERATIONS_CENTER_REPOSITORY_TOKEN = 'OPERATIONS_CENTER_REPOSITORY';

export interface OperationsOverviewReadModel {
  activeTripsCount: number;
  trackedVehiclesCount: number;
  openAlertsCount: number;
  criticalAlertsCount: number;
  activeSessionsCount: number;
}

export interface ActiveTripSummaryItem {
  tripId: string;
  status: string;
  plannedStartAt: string;
  plannedEndAt?: string;
  vehicleId?: string;
  driverId?: string;
  passengerCount: number;
}

export interface FleetVehiclePositionItem {
  vehicleId: string;
  fleetCode: string;
  plate: string;
  status: string;
  tripId?: string;
  latitude?: number;
  longitude?: number;
  speedMps?: number;
  recordedAtDevice?: string;
}

export interface RetentionPolicyRecord {
  tenantId: string;
  positionRetentionDays: number;
  lastPurgedAt?: Date;
  updatedAt: Date;
}

export interface IOperationsCenterRepository {
  saveAlert(alert: OperationalAlert, client?: PoolClient): Promise<void>;

  findAlertById(alertId: string, client?: PoolClient): Promise<OperationalAlert | null>;

  listAlerts(
    status?: OperationalAlertStatus,
    limit?: number,
    client?: PoolClient,
  ): Promise<OperationalAlert[]>;

  getOverview(client?: PoolClient): Promise<OperationsOverviewReadModel>;

  listActiveTrips(client?: PoolClient): Promise<ActiveTripSummaryItem[]>;

  listFleetMap(client?: PoolClient): Promise<FleetVehiclePositionItem[]>;

  getTripContext(tripId: string, client?: PoolClient): Promise<Record<string, unknown> | null>;

  isPassengerLinkedToTrip(
    employeeId: string,
    tripId: string,
    client?: PoolClient,
  ): Promise<boolean>;

  isPassengerLinkedToVehicle(
    employeeId: string,
    vehicleId: string,
    client?: PoolClient,
  ): Promise<boolean>;

  isDriverLinkedToTrip(
    driverId: string,
    tripId: string,
    client?: PoolClient,
  ): Promise<boolean>;

  upsertRetentionPolicy(
    tenantId: string,
    positionRetentionDays: number,
    now: Date,
    client?: PoolClient,
  ): Promise<RetentionPolicyRecord>;

  purgeExpiredPositions(
    tenantId: string,
    cutoffDate: Date,
    now: Date,
    client?: PoolClient,
  ): Promise<number>;
}
