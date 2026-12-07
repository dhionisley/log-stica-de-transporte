import type { PoolClient } from 'pg';
import type {
  CandidateVehicleForContingency,
  ContingencyPlan,
} from './contingency-plan.entity';

export const CONTINGENCY_REPOSITORY_TOKEN = 'CONTINGENCY_REPOSITORY';

export interface TripBreakdownContext {
  tripId: string;
  tripStatus: string;
  activeVehicleId?: string;
  activePassengerCount: number;
}

export interface IContingencyRepository {
  getTripBreakdownContext(tripId: string, client?: PoolClient): Promise<TripBreakdownContext | null>;

  listAvailableCandidateVehicles(
    excludeVehicleId: string,
    client?: PoolClient,
  ): Promise<CandidateVehicleForContingency[]>;

  savePlan(plan: ContingencyPlan, client?: PoolClient): Promise<void>;

  findPlanById(id: string, client?: PoolClient): Promise<ContingencyPlan | null>;

  markVehicleOutOfService(vehicleId: string, client?: PoolClient): Promise<void>;

  replaceActiveVehicleAssignment(
    tenantId: string,
    tripId: string,
    newVehicleId: string,
    newCapacitySnapshot: number,
    assignedBy: string | null,
    reason: string,
    now: Date,
    client?: PoolClient,
  ): Promise<void>;
}
