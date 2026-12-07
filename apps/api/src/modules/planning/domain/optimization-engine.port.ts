import type { Driver } from '../../workforce/domain/driver.entity';
import type { Vehicle } from '../../fleet/domain/vehicle.entity';
import type { TripStop } from '../../trips/domain/trip-stop.entity';
import type { TripPassenger } from '../../trips/domain/trip-passenger.entity';
import type { OptimizationPolicy } from './optimization-policy.entity';
import type {
  OptimizationDataQuality,
  OptimizationMode,
  OptimizationRunStatus,
} from './optimization-run.entity';
import type { TravelTimeMatrix } from './travel-time-matrix.entity';

export interface OptimizationTripInput {
  tripId: string;
  tripVersion: number;
  tripStatus: string;
  plannedStartAt: Date;
  plannedEndAt: Date;
  stops: TripStop[];
  passengers: TripPassenger[];
  currentDriverId?: string;
  currentVehicleId?: string;
  currentVehicleCapacity?: number;
  brokenVehicleId?: string;
}

export interface OptimizationSolveInput {
  tenantId: string;
  mode: OptimizationMode;
  policy: OptimizationPolicy;
  trip: OptimizationTripInput;
  candidateDrivers: Driver[];
  candidateVehicles: Vehicle[];
  busyDriverIds: Set<string>;
  busyVehicleIds: Set<string>;
  travelTimeMatrix?: TravelTimeMatrix;
  matrixFresh?: boolean;
  seed?: number;
  maxRuntimeMs?: number;
  maxAlternatives?: number;
}

export interface ImpactMetricsSnapshot {
  distanceMeters: number;
  durationSeconds: number;
  vehiclesUsed: number;
  peakSegmentOccupancy: number;
  totalSeatCapacity: number;
  utilizationRatio: number;
  disruptionCost: number;
  objectiveScore: number;
}

export interface StructuredRecommendationImpact {
  before: ImpactMetricsSnapshot;
  after: ImpactMetricsSnapshot;
  delta: {
    distanceMeters: number;
    durationSeconds: number;
    vehiclesUsed: number;
    utilizationRatio: number;
    disruptionCost: number;
    objectiveScore: number;
  };
  spareSeats: number;
  utilizationRatio: number;
  feasible: boolean;
}

export interface RescueVehicleAllocation {
  vehicleId: string;
  driverId: string;
  vehicleCapacity: number;
  allocatedSeats: number;
}

export type EngineProposal =
  | {
      action: 'ASSIGN_RESOURCES';
      tripId: string;
      expectedTripVersion: number;
      driverId: string;
      vehicleId: string;
      vehicleCapacity: number;
      requiredCapacity: number;
      keptCurrentAssignment: boolean;
    }
  | {
      action: 'MULTI_VEHICLE_RESCUE';
      tripId: string;
      expectedTripVersion: number;
      requiredCapacity: number;
      allocations: RescueVehicleAllocation[];
    };

export interface OptimizationEngineRecommendation {
  algorithmName: string;
  algorithmVersion: string;
  policyVersion: number;
  proposal: EngineProposal;
  impact: StructuredRecommendationImpact;
  explanation: string;
  reasons: string[];
  confidence: number;
}

export interface OptimizationSolveOutput {
  status: OptimizationRunStatus;
  feasible: boolean;
  algorithmName: string;
  algorithmVersion: string;
  seed: number;
  solveDurationMs: number;
  infeasibilityReasons: string[];
  overrideRequiredReasons: string[];
  dataQuality: OptimizationDataQuality;
  recommendations: OptimizationEngineRecommendation[];
  resultHash: string;
}

/**
 * OPT-01..OPT-10: Porta do motor de otimização (Heurístico / OR / Futuro ML Advisor).
 * Nunca altera Trip diretamente; sempre produz recomendações explicáveis e auditáveis.
 */
export interface IOptimizationEnginePort {
  solve(input: OptimizationSolveInput): OptimizationSolveOutput;
}

export const OPTIMIZATION_ENGINE_PORT_TOKEN = Symbol('IOptimizationEnginePort');
