import type { PoolClient } from 'pg';

export const FLEET_LIFECYCLE_REPOSITORY_TOKEN = 'FLEET_LIFECYCLE_REPOSITORY';

export interface RefuelingRecord {
  id: string;
  tenantId: string;
  vehicleId: string;
  driverId: string;
  occurredAt: Date;
  liters: string;
  totalAmount: string;
  currencyCode: string;
  odometer: number;
  odometerAnomaly: boolean;
  supplierName?: string;
  status: 'PENDING_REVIEW' | 'APPROVED' | 'FLAGGED' | 'REJECTED';
  reviewedBy?: string;
  reviewedAt?: Date;
  version: number;
}

export interface MaintenancePlanRecord {
  id: string;
  tenantId: string;
  vehicleId?: string;
  vehicleCategory?: string;
  name: string;
  mileageInterval?: number;
  timeIntervalDays?: number;
  warningThresholds: Record<string, unknown>;
  criticalThreshold: Record<string, unknown>;
  status: 'ACTIVE' | 'INACTIVE';
  version: number;
}

export interface MaintenanceEventRecord {
  id: string;
  tenantId: string;
  vehicleId: string;
  maintenancePlanId?: string;
  eventType: 'PREVENTIVE' | 'CORRECTIVE';
  scheduledAt?: Date;
  performedAt?: Date;
  odometer?: number;
  status: 'SCHEDULED' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED';
  costAmount: string;
  currencyCode: string;
  notes?: string;
  version: number;
}

export interface DocumentAlertPolicyRecord {
  id: string;
  tenantId: string;
  documentScope: 'VEHICLE' | 'DRIVER';
  documentType: string;
  daysBefore: number[];
  autoBlockOnExpiry: boolean;
}

export interface VehicleDocumentRow {
  id: string;
  vehicleId: string;
  documentType: string;
  expiresAt?: Date;
  status: string;
}

export interface IFleetLifecycleRepository {
  getVehicleOdometer(vehicleId: string, client?: PoolClient): Promise<number | null>;
  updateVehicleOdometer(vehicleId: string, odometer: number, client?: PoolClient): Promise<void>;
  setVehicleOperationalStatus(
    vehicleId: string,
    status: 'AVAILABLE' | 'IN_MAINTENANCE' | 'OUT_OF_SERVICE',
    client?: PoolClient,
  ): Promise<void>;

  insertRefueling(record: RefuelingRecord, lat?: number, lng?: number, client?: PoolClient): Promise<void>;
  listRefuelingsByVehicle(vehicleId: string, client?: PoolClient): Promise<RefuelingRecord[]>;
  reviewRefueling(
    refuelingId: string,
    status: 'APPROVED' | 'FLAGGED' | 'REJECTED',
    reviewerId: string | null,
    now: Date,
    client?: PoolClient,
  ): Promise<RefuelingRecord | null>;

  insertMaintenancePlan(plan: MaintenancePlanRecord, client?: PoolClient): Promise<void>;
  listMaintenancePlans(vehicleId: string, client?: PoolClient): Promise<MaintenancePlanRecord[]>;
  insertMaintenanceEvent(event: MaintenanceEventRecord, client?: PoolClient): Promise<void>;
  completeMaintenanceEvent(
    eventId: string,
    performedAt: Date,
    odometer: number | undefined,
    costAmount: string,
    notes: string | undefined,
    client?: PoolClient,
  ): Promise<MaintenanceEventRecord | null>;
  listMaintenanceEventsByVehicle(vehicleId: string, client?: PoolClient): Promise<MaintenanceEventRecord[]>;

  upsertDocumentAlertPolicy(
    tenantId: string,
    input: {
      documentScope: 'VEHICLE' | 'DRIVER';
      documentType: string;
      daysBefore: number[];
      autoBlockOnExpiry: boolean;
    },
    now: Date,
    client?: PoolClient,
  ): Promise<DocumentAlertPolicyRecord>;

  listDocumentAlertPolicies(client?: PoolClient): Promise<DocumentAlertPolicyRecord[]>;
  listVehicleDocuments(client?: PoolClient): Promise<VehicleDocumentRow[]>;
  markVehicleDocumentExpired(documentId: string, client?: PoolClient): Promise<void>;
  findFutureActiveTripIdsByVehicle(vehicleId: string, now: Date, client?: PoolClient): Promise<string[]>;
}
