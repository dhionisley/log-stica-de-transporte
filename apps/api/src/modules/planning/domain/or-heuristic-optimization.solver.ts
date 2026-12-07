import { createHash } from 'node:crypto';
import { EligibilityService } from '../../fleet/domain/eligibility.service';
import { SegmentCapacityCalculator } from '../../trips/domain/segment-capacity.calculator';
import type { Driver } from '../../workforce/domain/driver.entity';
import type { Vehicle } from '../../fleet/domain/vehicle.entity';
import type {
  EngineProposal,
  IOptimizationEnginePort,
  ImpactMetricsSnapshot,
  OptimizationEngineRecommendation,
  OptimizationSolveInput,
  OptimizationSolveOutput,
  RescueVehicleAllocation,
  StructuredRecommendationImpact,
} from './optimization-engine.port';
import type { OptimizationDataQuality, OptimizationRunStatus } from './optimization-run.entity';

interface ScoredCandidate {
  objectiveScore: number;
  disruptionCost: number;
  spareSeats: number;
  tieBreaker: string;
  recommendation: OptimizationEngineRecommendation;
}

function round4(n: number): number {
  return Number(n.toFixed(4));
}

function round2(n: number): number {
  return Number(n.toFixed(2));
}

function estimateTripDistanceAndDuration(input: OptimizationSolveInput): {
  distanceMeters: number;
  durationSeconds: number;
  usedMatrix: boolean;
} {
  const orderedStops = [...input.trip.stops].sort((a, b) => a.sequenceNo - b.sequenceNo);
  if (orderedStops.length < 2 || !input.travelTimeMatrix) {
    const fallbackDuration = Math.max(
      0,
      Math.round((input.trip.plannedEndAt.getTime() - input.trip.plannedStartAt.getTime()) / 1000),
    );
    return {
      distanceMeters: 0,
      durationSeconds: fallbackDuration,
      usedMatrix: false,
    };
  }

  let totalDistance = 0;
  let totalDuration = 0;
  let matchedLegs = 0;
  for (let i = 0; i < orderedStops.length - 1; i++) {
    const leg = input.travelTimeMatrix.getLeg(orderedStops[i].id, orderedStops[i + 1].id);
    if (leg) {
      totalDistance += leg.distanceMeters;
      totalDuration += leg.durationSeconds;
      matchedLegs++;
    }
  }

  if (matchedLegs === 0) {
    const fallbackDuration = Math.max(
      0,
      Math.round((input.trip.plannedEndAt.getTime() - input.trip.plannedStartAt.getTime()) / 1000),
    );
    return {
      distanceMeters: 0,
      durationSeconds: fallbackDuration,
      usedMatrix: false,
    };
  }

  return {
    distanceMeters: totalDistance,
    durationSeconds: totalDuration,
    usedMatrix: true,
  };
}

function buildDataQuality(input: OptimizationSolveInput, usedMatrix: boolean): {
  dataQuality: OptimizationDataQuality;
  confidence: number;
} {
  const degradationReasons: string[] = [];
  const routeMatrixFresh = Boolean(input.travelTimeMatrix && (input.matrixFresh ?? true));
  const provider = input.travelTimeMatrix?.provider ?? 'NONE';
  const trafficContext = input.travelTimeMatrix?.trafficContext ?? 'UNKNOWN';
  const unknownTraffic = trafficContext === 'UNKNOWN' || trafficContext === 'ESTIMATED_GEODESIC';

  if (!input.travelTimeMatrix || !usedMatrix) {
    degradationReasons.push('ROUTE_MATRIX_MISSING_OR_PARTIAL');
  } else if (!routeMatrixFresh) {
    degradationReasons.push('ROUTE_MATRIX_STALE');
  }

  if (unknownTraffic) {
    degradationReasons.push('UNKNOWN_REALTIME_TRAFFIC');
  }

  const missingEndTimeCount =
    input.trip.plannedEndAt.getTime() <= input.trip.plannedStartAt.getTime() ? 1 : 0;
  if (missingEndTimeCount > 0) {
    degradationReasons.push('INVALID_OR_MISSING_END_TIME');
  }

  const uncertainPassengerCount = input.trip.passengers.filter(
    (p) => p.status === 'EXPECTED',
  ).length;

  let confidence = 1.0;
  if (!routeMatrixFresh) confidence -= 0.15;
  if (unknownTraffic) confidence -= 0.1;
  if (missingEndTimeCount > 0) confidence -= 0.2;
  confidence = Math.max(0.25, round4(confidence));

  return {
    dataQuality: {
      routeMatrixFresh,
      routeMatrixProvider: provider,
      trafficContext,
      unknownTraffic,
      missingEndTimeCount,
      uncertainPassengerCount,
      degradationReasons,
    },
    confidence,
  };
}

function computeResultHash(payload: Record<string, unknown>): string {
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

/**
 * Motor de Otimização Determinístico/OR-Heurístico (Milestone M10).
 * Cumpre OPT-01..OPT-10:
 * - Hard constraints nunca são violadas;
 * - Capacidade avaliada por segmento [stop_i -> stop_{i+1}];
 * - Penalidade de estabilidade crescente por status da viagem em REPLANNING;
 * - Resgate multi-veículo em CONTINGENCY quando 1 veículo não comporta a demanda;
 * - Classificação explícita INFEASIBLE / INFEASIBLE_WITHOUT_OVERRIDE;
 * - Reprodutível por (snapshot, policyVersion, seed) dentro de maxRuntimeMs.
 */
export class OrHeuristicOptimizationSolver implements IOptimizationEnginePort {
  static readonly ALGORITHM_NAME = 'OR_HEURISTIC_VRP_SOLVER';
  static readonly ALGORITHM_VERSION = '2.0.0';

  solve(input: OptimizationSolveInput): OptimizationSolveOutput {
    const startHr = Date.now();
    const seed = input.seed ?? 42;
    const maxRuntimeMs = input.maxRuntimeMs ?? input.policy.defaultTimeBudgetMs;
    const maxAlternatives = input.maxAlternatives ?? 3;

    const infeasibilityReasons: string[] = [];
    const overrideRequiredReasons: string[] = [];

    // 1. Validação estrutural da viagem e capacidade por segmento (OPT-03)
    const capacityCalc = SegmentCapacityCalculator.calculate(
      input.trip.stops,
      input.trip.passengers,
      Number.MAX_SAFE_INTEGER,
    );
    const requiredCapacity = Math.max(1, capacityCalc.maxPlannedOccupancy);
    const totalDistinctPassengers = input.trip.passengers.filter(
      (p) => p.status !== 'CANCELLED' && p.status !== 'NO_SHOW',
    ).length;

    const { distanceMeters, durationSeconds, usedMatrix } =
      estimateTripDistanceAndDuration(input);
    const { dataQuality, confidence } = buildDataQuality(input, usedMatrix);

    // 2. Filtragem estrita de disponibilidade e exclusão de veículo avariado (OPT-02)
    const excludedVehicleIds = new Set<string>();
    if (input.trip.brokenVehicleId) {
      excludedVehicleIds.add(input.trip.brokenVehicleId);
    }

    const operationalVehicles = input.candidateVehicles.filter(
      (v) =>
        !excludedVehicleIds.has(v.id) &&
        v.status === 'ACTIVE' &&
        v.operationalStatus === 'AVAILABLE',
    );
    const operationalDrivers = input.candidateDrivers.filter((d) => d.status === 'ACTIVE');

    if (operationalVehicles.length === 0) {
      infeasibilityReasons.push('NO_OPERATIONAL_AVAILABLE_VEHICLES');
    }
    if (operationalDrivers.length === 0) {
      infeasibilityReasons.push('NO_ACTIVE_DRIVERS');
    }

    const freeVehicles = operationalVehicles.filter((v) => !input.busyVehicleIds.has(v.id));
    const freeDrivers = operationalDrivers.filter((d) => !input.busyDriverIds.has(d.id));

    // Baseline ("before") para cálculo de impacto estruturado (OPT-05)
    const beforeCapacity = input.trip.currentVehicleCapacity ?? 0;
    const beforeUtilization =
      beforeCapacity > 0 ? round4(requiredCapacity / beforeCapacity) : 0;
    const beforeSnapshot: ImpactMetricsSnapshot = {
      distanceMeters,
      durationSeconds,
      vehiclesUsed: input.trip.currentVehicleId ? 1 : 0,
      peakSegmentOccupancy: requiredCapacity,
      totalSeatCapacity: beforeCapacity,
      utilizationRatio: beforeUtilization,
      disruptionCost: 0,
      objectiveScore: 0,
    };

    const weights = input.policy.weights;
    const statusPenalty = input.policy.getStabilityPenaltyForTripStatus(input.trip.tripStatus);

    // 3. Avaliação de candidatos de veículo único
    const scoredCandidates: ScoredCandidate[] = [];
    let anyFreeVehicleFitsCapacity = false;
    let deadlineReached = false;

    // Ordena determinísticamente antes da busca para garantir reprodutibilidade por seed
    const sortedVehicles = [...freeVehicles].sort((a, b) => a.id.localeCompare(b.id));
    const sortedDrivers = [...freeDrivers].sort((a, b) => a.id.localeCompare(b.id));

    for (const vehicle of sortedVehicles) {
      if (Date.now() - startHr > maxRuntimeMs && scoredCandidates.length > 0) {
        deadlineReached = true;
        break;
      }

      if (vehicle.capacity < requiredCapacity) {
        continue;
      }
      anyFreeVehicleFitsCapacity = true;

      for (const driver of sortedDrivers) {
        const evalResult = EligibilityService.evaluatePair(
          driver,
          vehicle,
          input.trip.plannedStartAt,
        );
        if (!evalResult.isEligible) {
          continue;
        }

        const isSameVehicle =
          Boolean(input.trip.currentVehicleId) && input.trip.currentVehicleId === vehicle.id;
        const isSameDriver =
          Boolean(input.trip.currentDriverId) && input.trip.currentDriverId === driver.id;
        const keptCurrentAssignment = isSameVehicle && isSameDriver;

        // OPT-04: Penalidade de estabilidade em REPLANNING/INCREMENTAL proporcional ao status da viagem
        let changeUnits = 0;
        if (input.trip.currentVehicleId && !isSameVehicle) changeUnits += 1;
        if (input.trip.currentDriverId && !isSameDriver) changeUnits += 1;

        const modeAppliesStability =
          input.mode === 'REPLANNING' || input.mode === 'INCREMENTAL';
        const disruptionCost = modeAppliesStability
          ? round2(changeUnits * statusPenalty * weights.change)
          : 0;

        const spareSeats = vehicle.capacity - requiredCapacity;
        const utilizationRatio = round4(requiredCapacity / vehicle.capacity);
        const normalizedDistance = distanceMeters / 1000;
        const spareSeatPenalty = spareSeats * 0.5;

        const objectiveScore = round4(
          weights.vehicle * 1 +
            weights.distance * normalizedDistance +
            disruptionCost +
            spareSeatPenalty -
            weights.occupancyGain * utilizationRatio * 10,
        );

        const afterSnapshot: ImpactMetricsSnapshot = {
          distanceMeters,
          durationSeconds,
          vehiclesUsed: 1,
          peakSegmentOccupancy: requiredCapacity,
          totalSeatCapacity: vehicle.capacity,
          utilizationRatio,
          disruptionCost,
          objectiveScore,
        };

        const impact: StructuredRecommendationImpact = {
          before: beforeSnapshot,
          after: afterSnapshot,
          delta: {
            distanceMeters: afterSnapshot.distanceMeters - beforeSnapshot.distanceMeters,
            durationSeconds: afterSnapshot.durationSeconds - beforeSnapshot.durationSeconds,
            vehiclesUsed: afterSnapshot.vehiclesUsed - beforeSnapshot.vehiclesUsed,
            utilizationRatio: round4(
              afterSnapshot.utilizationRatio - beforeSnapshot.utilizationRatio,
            ),
            disruptionCost: afterSnapshot.disruptionCost,
            objectiveScore,
          },
          spareSeats,
          utilizationRatio,
          feasible: true,
        };

        const reasons: string[] = [
          `Veículo ${vehicle.fleetCode} (cap ${vehicle.capacity}) atende pico de ${requiredCapacity} assento(s) por segmento${
            totalDistinctPassengers > requiredCapacity
              ? ` (reutilizando assentos liberados entre paradas para ${totalDistinctPassengers} passageiros totais)`
              : ''
          }.`,
          `Motorista CNH ${driver.licenseCategory} elegível e sem conflito temporal.`,
        ];
        if (keptCurrentAssignment) {
          reasons.push(
            `Mantém alocação atual da viagem (${input.trip.tripStatus}), evitando custo de disrupção operacional.`,
          );
        } else if (disruptionCost > 0) {
          reasons.push(
            `Troca de recurso incorre em penalidade de estabilidade de ${disruptionCost} para viagem ${input.trip.tripStatus}.`,
          );
        }

        const proposal: EngineProposal = {
          action: 'ASSIGN_RESOURCES',
          tripId: input.trip.tripId,
          expectedTripVersion: input.trip.tripVersion,
          driverId: driver.id,
          vehicleId: vehicle.id,
          vehicleCapacity: vehicle.capacity,
          requiredCapacity,
          keptCurrentAssignment,
        };

        scoredCandidates.push({
          objectiveScore,
          disruptionCost,
          spareSeats,
          tieBreaker: `${vehicle.id}:${driver.id}:${seed}`,
          recommendation: {
            algorithmName: OrHeuristicOptimizationSolver.ALGORITHM_NAME,
            algorithmVersion: OrHeuristicOptimizationSolver.ALGORITHM_VERSION,
            policyVersion: input.policy.policyVersion,
            proposal,
            impact,
            explanation: reasons.join(' '),
            reasons,
            confidence,
          },
        });
      }
    }

    // 4. Se modo CONTINGENCY ou BATCH e nenhum veículo único bastou, tenta resgate multi-veículo (Seção 25)
    if (
      scoredCandidates.length === 0 &&
      (input.mode === 'CONTINGENCY' || input.mode === 'BATCH') &&
      sortedVehicles.length >= 2 &&
      sortedDrivers.length >= 2
    ) {
      const rescue = this.buildMultiVehicleRescue(
        input,
        sortedVehicles,
        sortedDrivers,
        requiredCapacity,
        beforeSnapshot,
        distanceMeters,
        durationSeconds,
        confidence,
      );
      if (rescue) {
        scoredCandidates.push(rescue);
      }
    }

    // 5. Tratamento explícito de inviabilidade / INFEASIBLE_WITHOUT_OVERRIDE (Seções 5 e 30, OPT-10)
    if (scoredCandidates.length === 0) {
      const hasOverrideableScheduleSolution = this.checkIfFeasibleWithScheduleOverride(
        operationalVehicles,
        operationalDrivers,
        requiredCapacity,
        input.trip.plannedStartAt,
      );

      let status: OptimizationRunStatus = 'INFEASIBLE';
      if (hasOverrideableScheduleSolution) {
        status = 'INFEASIBLE_WITHOUT_OVERRIDE';
        overrideRequiredReasons.push(
          'SCHEDULE_OVERLAP_OVERRIDE_REQUIRED: eligible driver/vehicle pair exists but has overlapping trip assignment',
        );
        infeasibilityReasons.push('ALL_ELIGIBLE_RESOURCES_BUSY_IN_TIME_WINDOW');
      } else {
        if (freeVehicles.length === 0 && operationalVehicles.length > 0) {
          infeasibilityReasons.push('ALL_OPERATIONAL_VEHICLES_BUSY');
        }
        if (freeDrivers.length === 0 && operationalDrivers.length > 0) {
          infeasibilityReasons.push('ALL_ACTIVE_DRIVERS_BUSY');
        }
        if (freeVehicles.length > 0 && !anyFreeVehicleFitsCapacity) {
          const maxCap = Math.max(...freeVehicles.map((v) => v.capacity), 0);
          infeasibilityReasons.push(
            `INSUFFICIENT_SEGMENT_CAPACITY: required=${requiredCapacity}, maxSingleVehicleCapacity=${maxCap}`,
          );
        }
        if (infeasibilityReasons.length === 0) {
          infeasibilityReasons.push('NO_ELIGIBLE_COMPATIBLE_DRIVER_VEHICLE_PAIR');
        }
      }

      const solveDurationMs = Math.max(0, Date.now() - startHr);
      const resultHash = computeResultHash({
        status,
        seed,
        policyVersion: input.policy.policyVersion,
        infeasibilityReasons,
        overrideRequiredReasons,
        recommendations: [],
      });

      return {
        status,
        feasible: false,
        algorithmName: OrHeuristicOptimizationSolver.ALGORITHM_NAME,
        algorithmVersion: OrHeuristicOptimizationSolver.ALGORITHM_VERSION,
        seed,
        solveDurationMs,
        infeasibilityReasons,
        overrideRequiredReasons,
        dataQuality,
        recommendations: [],
        resultHash,
      };
    }

    // 6. Ordenação determinística (menor objectiveScore, menor disruptionCost, menor spareSeats, tieBreaker)
    scoredCandidates.sort((a, b) => {
      if (a.objectiveScore !== b.objectiveScore) return a.objectiveScore - b.objectiveScore;
      if (a.disruptionCost !== b.disruptionCost) return a.disruptionCost - b.disruptionCost;
      if (a.spareSeats !== b.spareSeats) return a.spareSeats - b.spareSeats;
      return a.tieBreaker.localeCompare(b.tieBreaker);
    });

    const selected = scoredCandidates
      .slice(0, maxAlternatives)
      .map((c) => c.recommendation);
    const status: OptimizationRunStatus = deadlineReached ? 'TIMEOUT_PARTIAL' : 'FEASIBLE';
    const solveDurationMs = Math.max(0, Date.now() - startHr);

    const resultHash = computeResultHash({
      status,
      seed,
      policyVersion: input.policy.policyVersion,
      proposals: selected.map((r) => r.proposal),
      scores: selected.map((r) => r.impact.after.objectiveScore),
    });

    return {
      status,
      feasible: true,
      algorithmName: OrHeuristicOptimizationSolver.ALGORITHM_NAME,
      algorithmVersion: OrHeuristicOptimizationSolver.ALGORITHM_VERSION,
      seed,
      solveDurationMs,
      infeasibilityReasons: [],
      overrideRequiredReasons: [],
      dataQuality,
      recommendations: selected,
      resultHash,
    };
  }

  private buildMultiVehicleRescue(
    input: OptimizationSolveInput,
    freeVehicles: Vehicle[],
    freeDrivers: Driver[],
    requiredCapacity: number,
    beforeSnapshot: ImpactMetricsSnapshot,
    distanceMeters: number,
    durationSeconds: number,
    confidence: number,
  ): ScoredCandidate | null {
    // Seleciona veículos em ordem decrescente de capacidade pareando motoristas elegíveis distintos
    const vehiclesByCapDesc = [...freeVehicles].sort((a, b) => {
      if (b.capacity !== a.capacity) return b.capacity - a.capacity;
      return a.id.localeCompare(b.id);
    });

    const usedDrivers = new Set<string>();
    const allocations: RescueVehicleAllocation[] = [];
    let remaining = requiredCapacity;

    for (const vehicle of vehiclesByCapDesc) {
      if (remaining <= 0) break;
      const eligibleDriver = freeDrivers.find(
        (d) =>
          !usedDrivers.has(d.id) &&
          EligibilityService.evaluatePair(d, vehicle, input.trip.plannedStartAt).isEligible,
      );
      if (!eligibleDriver) continue;

      usedDrivers.add(eligibleDriver.id);
      const allocatedSeats = Math.min(remaining, vehicle.capacity);
      allocations.push({
        vehicleId: vehicle.id,
        driverId: eligibleDriver.id,
        vehicleCapacity: vehicle.capacity,
        allocatedSeats,
      });
      remaining -= allocatedSeats;
    }

    if (remaining > 0 || allocations.length < 2) {
      return null;
    }

    const totalSeatCapacity = allocations.reduce((acc, a) => acc + a.vehicleCapacity, 0);
    const spareSeats = totalSeatCapacity - requiredCapacity;
    const utilizationRatio = round4(requiredCapacity / totalSeatCapacity);
    const weights = input.policy.weights;
    const objectiveScore = round4(
      weights.vehicle * allocations.length +
        weights.distance * ((distanceMeters * allocations.length) / 1000) +
        spareSeats * 0.5 -
        weights.occupancyGain * utilizationRatio * 10,
    );

    const afterSnapshot: ImpactMetricsSnapshot = {
      distanceMeters: distanceMeters * allocations.length,
      durationSeconds,
      vehiclesUsed: allocations.length,
      peakSegmentOccupancy: requiredCapacity,
      totalSeatCapacity,
      utilizationRatio,
      disruptionCost: 0,
      objectiveScore,
    };

    const impact: StructuredRecommendationImpact = {
      before: beforeSnapshot,
      after: afterSnapshot,
      delta: {
        distanceMeters: afterSnapshot.distanceMeters - beforeSnapshot.distanceMeters,
        durationSeconds: 0,
        vehiclesUsed: afterSnapshot.vehiclesUsed - beforeSnapshot.vehiclesUsed,
        utilizationRatio: round4(utilizationRatio - beforeSnapshot.utilizationRatio),
        disruptionCost: 0,
        objectiveScore,
      },
      spareSeats,
      utilizationRatio,
      feasible: true,
    };

    const reasons = [
      `Nenhum veículo isolado atende ${requiredCapacity} assentos no segmento de pico.`,
      `Resgate multi-veículo com ${allocations.length} veículos elegíveis totalizando ${totalSeatCapacity} assentos (${spareSeats} livres).`,
    ];

    return {
      objectiveScore,
      disruptionCost: 0,
      spareSeats,
      tieBreaker: allocations.map((a) => `${a.vehicleId}:${a.driverId}`).join('|'),
      recommendation: {
        algorithmName: OrHeuristicOptimizationSolver.ALGORITHM_NAME,
        algorithmVersion: OrHeuristicOptimizationSolver.ALGORITHM_VERSION,
        policyVersion: input.policy.policyVersion,
        proposal: {
          action: 'MULTI_VEHICLE_RESCUE',
          tripId: input.trip.tripId,
          expectedTripVersion: input.trip.tripVersion,
          requiredCapacity,
          allocations,
        },
        impact,
        explanation: reasons.join(' '),
        reasons,
        confidence,
      },
    };
  }

  private checkIfFeasibleWithScheduleOverride(
    operationalVehicles: Vehicle[],
    operationalDrivers: Driver[],
    requiredCapacity: number,
    plannedStartAt: Date,
  ): boolean {
    for (const vehicle of operationalVehicles) {
      if (vehicle.capacity < requiredCapacity) continue;
      for (const driver of operationalDrivers) {
        if (EligibilityService.evaluatePair(driver, vehicle, plannedStartAt).isEligible) {
          return true;
        }
      }
    }
    return false;
  }
}
