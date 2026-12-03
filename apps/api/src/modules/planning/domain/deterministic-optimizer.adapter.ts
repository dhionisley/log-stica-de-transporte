import { Injectable } from '@nestjs/common';
import { EligibilityService } from '../../fleet/domain/eligibility.service';
import type {
  GeneratedRecommendationCandidate,
  IOptimizerPort,
  OptimizeTripResourcesInput,
  OptimizeTripResourcesOutput,
} from './optimizer.port';

/**
 * Planejador determinístico inicial (Milestone M4).
 * Avalia elegibilidade de motorista e veículo via EligibilityService,
 * respeita capacidade física mínima e ranqueia por estratégia best-fit (menor folga de assentos).
 * NUNCA muta Trip diretamente: apenas produz recomendações auditáveis.
 */
@Injectable()
export class DeterministicOptimizerAdapter implements IOptimizerPort {
  static readonly ALGORITHM_NAME = 'DETERMINISTIC_BEST_FIT';
  static readonly ALGORITHM_VERSION = '1.0.0';

  recommendResourcesForTrip(input: OptimizeTripResourcesInput): OptimizeTripResourcesOutput {
    const infeasibilityReasons: string[] = [];
    const maxAlternatives = input.maxAlternatives ?? 3;

    const availableVehicles = input.candidateVehicles.filter(
      (v) => !input.busyVehicleIds.has(v.id),
    );
    const availableDrivers = input.candidateDrivers.filter(
      (d) => !input.busyDriverIds.has(d.id),
    );

    if (availableVehicles.length === 0) {
      infeasibilityReasons.push('NO_AVAILABLE_VEHICLES');
    }
    if (availableDrivers.length === 0) {
      infeasibilityReasons.push('NO_AVAILABLE_DRIVERS');
    }

    const candidates: Array<{
      spareSeats: number;
      recommendation: GeneratedRecommendationCandidate;
    }> = [];

    let capacityMatched = false;

    for (const vehicle of availableVehicles) {
      if (vehicle.capacity < input.requiredCapacity) {
        continue;
      }
      capacityMatched = true;

      for (const driver of availableDrivers) {
        const evalResult = EligibilityService.evaluatePair(driver, vehicle, input.plannedStartAt);
        if (!evalResult.isEligible) {
          continue;
        }

        const spareSeats = vehicle.capacity - input.requiredCapacity;
        const utilizationRatio =
          vehicle.capacity > 0
            ? Number((input.requiredCapacity / vehicle.capacity).toFixed(4))
            : 0;

        candidates.push({
          spareSeats,
          recommendation: {
            algorithmName: DeterministicOptimizerAdapter.ALGORITHM_NAME,
            algorithmVersion: DeterministicOptimizerAdapter.ALGORITHM_VERSION,
            proposal: {
              action: 'ASSIGN_RESOURCES',
              tripId: input.tripId,
              expectedTripVersion: input.tripVersion,
              driverId: driver.id,
              vehicleId: vehicle.id,
              vehicleCapacity: vehicle.capacity,
              requiredCapacity: input.requiredCapacity,
            },
            impact: {
              spareSeats,
              utilizationRatio,
              feasible: true,
            },
            explanation: `Best-fit eligible pair: vehicle ${vehicle.fleetCode} (cap ${vehicle.capacity}) + driver CNH ${driver.licenseCategory} with ${spareSeats} spare seats.`,
          },
        });
      }
    }

    if (candidates.length === 0) {
      if (availableVehicles.length > 0 && !capacityMatched) {
        infeasibilityReasons.push('NO_VEHICLE_MEETS_REQUIRED_CAPACITY');
      } else if (availableVehicles.length > 0 && availableDrivers.length > 0) {
        infeasibilityReasons.push('NO_ELIGIBLE_COMPATIBLE_DRIVER_VEHICLE_PAIR');
      }
      return {
        feasible: false,
        status: 'INFEASIBLE',
        infeasibilityReasons,
        recommendations: [],
      };
    }

    // Ordenação determinística: menor folga de assentos (best-fit), desempate por IDs
    candidates.sort((a, b) => {
      if (a.spareSeats !== b.spareSeats) {
        return a.spareSeats - b.spareSeats;
      }
      const vCmp = a.recommendation.proposal.vehicleId.localeCompare(
        b.recommendation.proposal.vehicleId,
      );
      if (vCmp !== 0) return vCmp;
      return a.recommendation.proposal.driverId.localeCompare(
        b.recommendation.proposal.driverId,
      );
    });

    return {
      feasible: true,
      status: 'FEASIBLE',
      infeasibilityReasons: [],
      recommendations: candidates.slice(0, maxAlternatives).map((c) => c.recommendation),
    };
  }
}
