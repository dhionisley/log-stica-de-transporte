import type { Driver } from '../../workforce/domain/driver.entity';
import type { Vehicle } from '../../fleet/domain/vehicle.entity';
import type {
  RecommendationImpact,
  ResourceAssignmentProposal,
} from './planning.types';

export interface OptimizeTripResourcesInput {
  tenantId: string;
  tripId: string;
  tripVersion: number;
  plannedStartAt: Date;
  requiredCapacity: number;
  candidateDrivers: Driver[];
  candidateVehicles: Vehicle[];
  busyDriverIds: Set<string>;
  busyVehicleIds: Set<string>;
  maxAlternatives?: number;
}

export interface GeneratedRecommendationCandidate {
  algorithmName: string;
  algorithmVersion: string;
  proposal: ResourceAssignmentProposal;
  impact: RecommendationImpact;
  explanation: string;
}

export interface OptimizeTripResourcesOutput {
  feasible: boolean;
  status: 'FEASIBLE' | 'INFEASIBLE';
  infeasibilityReasons: string[];
  recommendations: GeneratedRecommendationCandidate[];
}

export interface IOptimizerPort {
  recommendResourcesForTrip(input: OptimizeTripResourcesInput): OptimizeTripResourcesOutput;
}

export const OPTIMIZER_PORT_TOKEN = Symbol('IOptimizerPort');
