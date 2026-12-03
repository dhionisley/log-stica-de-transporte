import type { PoolClient } from 'pg';
import type { VehicleInspection } from './vehicle-inspection.entity';
import type {
  DetectedDivergence,
  HandoverRecordSnapshot,
  VehicleHandover,
} from './vehicle-handover.entity';

export const FLEET_OPERATIONS_REPOSITORY_TOKEN = 'FLEET_OPERATIONS_REPOSITORY';

export interface PersistedHandoverDivergence extends DetectedDivergence {
  id: string;
  handoverId: string;
  status: 'OPEN' | 'REVIEWED' | 'RESOLVED';
  createdAt: Date;
}

export interface IFleetOperationsRepository {
  saveInspection(inspection: VehicleInspection, client?: PoolClient): Promise<void>;
  findInspectionById(id: string, client?: PoolClient): Promise<VehicleInspection | null>;
  listInspectionsByVehicle(vehicleId: string, client?: PoolClient): Promise<VehicleInspection[]>;

  updateVehicleOdometerIfHigher(vehicleId: string, odometer: number, client?: PoolClient): Promise<void>;
  blockVehicleOperationalStatus(vehicleId: string, client?: PoolClient): Promise<void>;
  findFutureActiveTripIdsByVehicle(vehicleId: string, now: Date, client?: PoolClient): Promise<string[]>;

  saveHandover(handover: VehicleHandover, client?: PoolClient): Promise<void>;
  findHandoverById(id: string, client?: PoolClient): Promise<VehicleHandover | null>;
  insertHandoverRecord(
    tenantId: string,
    handoverId: string,
    record: HandoverRecordSnapshot,
    client?: PoolClient,
  ): Promise<void>;
  listHandoverRecords(handoverId: string, client?: PoolClient): Promise<HandoverRecordSnapshot[]>;
  insertHandoverDivergences(
    tenantId: string,
    handoverId: string,
    divergences: DetectedDivergence[],
    now: Date,
    client?: PoolClient,
  ): Promise<PersistedHandoverDivergence[]>;
  listHandoverDivergences(
    handoverId: string,
    client?: PoolClient,
  ): Promise<PersistedHandoverDivergence[]>;
}
