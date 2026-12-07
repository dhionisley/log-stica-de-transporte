import { randomUUID } from 'node:crypto';
import { SafetyDomainError } from './safety.types';

export type ContingencyStrategy = 'REPLACE_VEHICLE' | 'SPLIT_TRIP' | 'MANUAL_INTERVENTION';
export type ContingencyStatus = 'OPEN' | 'RECOMMENDED' | 'APPROVED' | 'EXECUTED' | 'CANCELLED';

export interface CandidateVehicleForContingency {
  vehicleId: string;
  fleetCode: string;
  capacity: number;
}

export interface ContingencyVehicleAllocation {
  vehicleId: string;
  fleetCode: string;
  allocatedSeats: number;
  vehicleCapacity: number;
}

export interface BreakdownRecommendationResult {
  strategy: ContingencyStrategy;
  allocations: ContingencyVehicleAllocation[];
  reason: string;
}

/**
 * Motor determinístico de recomendação de contingência de pane (sem mutar a Trip).
 * 1. Best-fit veículo único com capacidade >= passengerCount -> REPLACE_VEHICLE
 * 2. Divisão greedy entre múltiplos veículos disponíveis -> SPLIT_TRIP
 * 3. Capacidade total insuficiente -> MANUAL_INTERVENTION
 */
export function computeBreakdownRecommendation(
  passengerCount: number,
  availableVehicles: CandidateVehicleForContingency[],
): BreakdownRecommendationResult {
  const demand = Math.max(1, passengerCount);
  const candidates = [...availableVehicles].filter((v) => v.capacity > 0);

  if (candidates.length === 0) {
    return {
      strategy: 'MANUAL_INTERVENTION',
      allocations: [],
      reason: 'No eligible available vehicles found in fleet for breakdown contingency',
    };
  }

  // 1. Best-fit single vehicle
  const singleFits = candidates
    .filter((v) => v.capacity >= demand)
    .sort((a, b) => a.capacity - b.capacity);

  if (singleFits.length > 0) {
    const chosen = singleFits[0];
    return {
      strategy: 'REPLACE_VEHICLE',
      allocations: [
        {
          vehicleId: chosen.vehicleId,
          fleetCode: chosen.fleetCode,
          allocatedSeats: demand,
          vehicleCapacity: chosen.capacity,
        },
      ],
      reason: `Single replacement vehicle ${chosen.fleetCode} covers ${demand} passengers (capacity ${chosen.capacity})`,
    };
  }

  // 2. Greedy split across largest available vehicles
  const sortedDesc = [...candidates].sort((a, b) => b.capacity - a.capacity);
  let remaining = demand;
  const allocations: ContingencyVehicleAllocation[] = [];

  for (const v of sortedDesc) {
    if (remaining <= 0) break;
    const take = Math.min(remaining, v.capacity);
    allocations.push({
      vehicleId: v.vehicleId,
      fleetCode: v.fleetCode,
      allocatedSeats: take,
      vehicleCapacity: v.capacity,
    });
    remaining -= take;
  }

  if (remaining === 0) {
    return {
      strategy: 'SPLIT_TRIP',
      allocations,
      reason: `No single vehicle fits ${demand} passengers; split recommended across ${allocations.length} vehicles`,
    };
  }

  return {
    strategy: 'MANUAL_INTERVENTION',
    allocations: [],
    reason: `Total available fleet capacity insufficient for ${demand} passengers (short by ${remaining} seats)`,
  };
}

export interface ContingencyPlanProps {
  id: string;
  tenantId: string;
  tripId: string;
  occurrenceId?: string;
  brokenVehicleId: string;
  activePassengerCount: number;
  strategy: ContingencyStrategy;
  recommendedAllocations: ContingencyVehicleAllocation[];
  recommendationReason: string;
  status: ContingencyStatus;
  approvedBy?: string;
  approvedAt?: Date;
  executedAt?: Date;
  version: number;
  createdAt: Date;
}

export class ContingencyPlan {
  private constructor(private props: ContingencyPlanProps) {}

  static createRecommended(input: {
    id?: string;
    tenantId: string;
    tripId: string;
    occurrenceId?: string;
    brokenVehicleId: string;
    activePassengerCount: number;
    recommendation: BreakdownRecommendationResult;
    now?: Date;
  }): ContingencyPlan {
    return new ContingencyPlan({
      id: input.id ?? randomUUID(),
      tenantId: input.tenantId,
      tripId: input.tripId,
      occurrenceId: input.occurrenceId,
      brokenVehicleId: input.brokenVehicleId,
      activePassengerCount: input.activePassengerCount,
      strategy: input.recommendation.strategy,
      recommendedAllocations: input.recommendation.allocations,
      recommendationReason: input.recommendation.reason,
      status: 'RECOMMENDED',
      version: 1,
      createdAt: input.now ?? new Date(),
    });
  }

  static reconstitute(props: ContingencyPlanProps): ContingencyPlan {
    return new ContingencyPlan(props);
  }

  get id(): string {
    return this.props.id;
  }

  get tenantId(): string {
    return this.props.tenantId;
  }

  get tripId(): string {
    return this.props.tripId;
  }

  get occurrenceId(): string | undefined {
    return this.props.occurrenceId;
  }

  get brokenVehicleId(): string {
    return this.props.brokenVehicleId;
  }

  get activePassengerCount(): number {
    return this.props.activePassengerCount;
  }

  get strategy(): ContingencyStrategy {
    return this.props.strategy;
  }

  get recommendedAllocations(): ContingencyVehicleAllocation[] {
    return this.props.recommendedAllocations;
  }

  get recommendationReason(): string {
    return this.props.recommendationReason;
  }

  get status(): ContingencyStatus {
    return this.props.status;
  }

  get approvedBy(): string | undefined {
    return this.props.approvedBy;
  }

  get approvedAt(): Date | undefined {
    return this.props.approvedAt;
  }

  get executedAt(): Date | undefined {
    return this.props.executedAt;
  }

  get version(): number {
    return this.props.version;
  }

  get createdAt(): Date {
    return this.props.createdAt;
  }

  approve(actorId?: string, now: Date = new Date()): void {
    if (this.props.status !== 'RECOMMENDED') {
      throw new SafetyDomainError(
        `Cannot approve contingency plan in status ${this.props.status}`,
        'INVALID_CONTINGENCY_STATE',
      );
    }
    this.props.status = 'APPROVED';
    this.props.approvedBy = actorId;
    this.props.approvedAt = now;
  }

  markExecuted(now: Date = new Date()): void {
    if (this.props.status !== 'APPROVED') {
      throw new SafetyDomainError(
        'Contingency plan must be explicitly approved by a human operator before execution',
        'CONTINGENCY_NOT_APPROVED',
      );
    }
    this.props.status = 'EXECUTED';
    this.props.executedAt = now;
  }

  cancel(): void {
    if (this.props.status === 'EXECUTED') {
      throw new SafetyDomainError('Cannot cancel an executed contingency plan', 'INVALID_CONTINGENCY_STATE');
    }
    this.props.status = 'CANCELLED';
  }
}
