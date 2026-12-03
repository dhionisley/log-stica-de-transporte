import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { POSTGRES_POOL } from '../../../common/database/database.module';
import { PostgresOutboxRepository } from '../../outbox/infrastructure/postgres-outbox.repository';
import {
  TRIP_REPOSITORY_TOKEN,
  type ITripRepository,
} from '../../trips/domain/trip.repository';
import {
  DriverAssignment,
  VehicleAssignment,
} from '../../trips/domain/trip-assignments.entity';
import { SegmentCapacityCalculator } from '../../trips/domain/segment-capacity.calculator';
import {
  WORKFORCE_REPOSITORY_TOKEN,
  type IWorkforceRepository,
} from '../../workforce/domain/workforce.repository';
import {
  VEHICLE_REPOSITORY_TOKEN,
  type IVehicleRepository,
} from '../../fleet/domain/vehicle.repository';
import { EligibilityService } from '../../fleet/domain/eligibility.service';
import { RoutePlan } from '../domain/route-plan.entity';
import { PlanningSnapshot } from '../domain/planning-snapshot.entity';
import {
  OptimizationRecommendation,
  type RecommendationApplicationRecord,
} from '../domain/optimization-recommendation.entity';
import {
  type IOptimizerPort,
  OPTIMIZER_PORT_TOKEN,
} from '../domain/optimizer.port';
import {
  type IPlanningRepository,
  type ListRecommendationsFilter,
  PLANNING_REPOSITORY_TOKEN,
} from '../domain/planning.repository';
import {
  type RecommendationStatus,
  type ResourceAssignmentProposal,
  type RouteCoordinate,
  type RoutePlanStatus,
  StaleRecommendationError,
} from '../domain/planning.types';
import { toIntegrationPayload } from '../domain/planning.events';

export interface CreateRoutePlanDto {
  provider?: string;
  providerRouteRef?: string;
  distanceMeters?: number;
  durationSeconds?: number;
  geometry?: RouteCoordinate[];
  metadata?: Record<string, unknown>;
}

export interface RecommendTripResourcesDto {
  validForMinutes?: number;
  maxAlternatives?: number;
}

export interface ApproveRecommendationDto {
  reviewReason?: string;
}

export interface RejectRecommendationDto {
  reason: string;
}

export interface RoutePlanResponseDto {
  id: string;
  tripId: string;
  provider: string;
  providerRouteRef?: string;
  generatedAt: string;
  distanceMeters?: number;
  durationSeconds?: number;
  geometry?: RouteCoordinate[];
  status: RoutePlanStatus;
  metadata: Record<string, unknown>;
}

export interface RecommendationResponseDto {
  id: string;
  tenantId: string;
  planningSnapshotId: string;
  tripId?: string;
  algorithmName: string;
  algorithmVersion: string;
  status: RecommendationStatus;
  validUntil?: string;
  impact: Record<string, unknown>;
  proposal: Record<string, unknown>;
  explanation?: string;
  reviewedBy?: string;
  reviewedAt?: string;
  reviewReason?: string;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface TripTimelineEntryDto {
  category: 'TRIP' | 'STOP' | 'DRIVER_ASSIGNMENT' | 'VEHICLE_ASSIGNMENT' | 'ROUTE_PLAN' | 'RECOMMENDATION';
  occurredAt: string;
  title: string;
  details: Record<string, unknown>;
}

export class PlanningTripNotFoundError extends Error {
  constructor(id: string) {
    super(`Trip not found: ${id}`);
    this.name = 'PlanningTripNotFoundError';
  }
}

export class RecommendationNotFoundError extends Error {
  constructor(id: string) {
    super(`Optimization recommendation not found: ${id}`);
    this.name = 'RecommendationNotFoundError';
  }
}

export class RecommendationApplicationFailedError extends Error {
  public readonly code = 'RECOMMENDATION_APPLICATION_FAILED';

  constructor(
    public readonly recommendationId: string,
    public readonly reason: string,
  ) {
    super(`Failed to apply recommendation ${recommendationId}: ${reason}`);
    this.name = 'RecommendationApplicationFailedError';
  }
}

function toUuidOrNull(val?: string | null): string | null {
  if (!val) return null;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val)
    ? val
    : null;
}

@Injectable()
export class PlanningManagementService {
  constructor(
    @Inject(POSTGRES_POOL)
    private readonly pool: Pool,
    @Inject(PLANNING_REPOSITORY_TOKEN)
    private readonly planningRepository: IPlanningRepository,
    @Inject(TRIP_REPOSITORY_TOKEN)
    private readonly tripRepository: ITripRepository,
    @Inject(WORKFORCE_REPOSITORY_TOKEN)
    private readonly workforceRepository: IWorkforceRepository,
    @Inject(VEHICLE_REPOSITORY_TOKEN)
    private readonly vehicleRepository: IVehicleRepository,
    @Inject(OPTIMIZER_PORT_TOKEN)
    private readonly optimizer: IOptimizerPort,
    private readonly outboxRepository: PostgresOutboxRepository,
  ) {}

  private async withTenantTransaction<T>(
    tenantId: string,
    operation: (client: PoolClient) => Promise<T>,
  ): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId]);
      const result = await operation(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  /**
   * Registra um novo plano de rota para a viagem, preservando o anterior como SUPERSEDED.
   */
  async createRoutePlan(
    tenantId: string,
    tripId: string,
    dto: CreateRoutePlanDto,
    actorId = 'system',
  ): Promise<RoutePlanResponseDto> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const trip = await this.tripRepository.findTripById(tripId, undefined, client);
      if (!trip) {
        throw new PlanningTripNotFoundError(tripId);
      }

      const now = new Date();
      const previous = await this.planningRepository.findActiveRoutePlan(trip.id, client);
      if (previous) {
        previous.markSuperseded(now);
        await this.planningRepository.saveRoutePlan(previous, client);
      }

      const routePlan = RoutePlan.create({
        tenantId,
        tripId: trip.id,
        provider: dto.provider,
        providerRouteRef: dto.providerRouteRef,
        distanceMeters: dto.distanceMeters,
        durationSeconds: dto.durationSeconds,
        geometry: dto.geometry,
        metadata: dto.metadata,
        now,
      });

      await this.planningRepository.saveRoutePlan(routePlan, client);
      await this.planningRepository.updateTripRoutePlanId(trip.id, routePlan.id, client);

      await this.outboxRepository.append(client, {
        eventId: randomUUID(),
        tenantId,
        aggregateType: 'Trip',
        aggregateId: trip.id,
        aggregateVersion: trip.version,
        schemaVersion: 1,
        occurredAt: now,
        eventType: 'TripRoutePlanCreated',
        payload: toIntegrationPayload({
          tripId: trip.id,
          routePlanId: routePlan.id,
          supersededRoutePlanId: previous?.id,
          provider: routePlan.provider,
          distanceMeters: routePlan.distanceMeters,
          durationSeconds: routePlan.durationSeconds,
        }),
      });

      await client.query(
        `INSERT INTO audit.audit_records (
           tenant_id, actor_type, actor_id, action, resource_type, resource_id, after_state
         ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
        [
          tenantId,
          'USER',
          toUuidOrNull(actorId),
          'ROUTE_PLAN_CREATED',
          'RoutePlan',
          routePlan.id,
          JSON.stringify({
            tripId: trip.id,
            provider: routePlan.provider,
            distanceMeters: routePlan.distanceMeters,
            supersededRoutePlanId: previous?.id,
          }),
        ],
      );

      return this.toRoutePlanDto(routePlan);
    });
  }

  async listRoutePlans(tenantId: string, tripId: string): Promise<RoutePlanResponseDto[]> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const trip = await this.tripRepository.findTripById(tripId, undefined, client);
      if (!trip) {
        throw new PlanningTripNotFoundError(tripId);
      }
      const plans = await this.planningRepository.listRoutePlans(trip.id, client);
      return plans.map((p) => this.toRoutePlanDto(p));
    });
  }

  /**
   * Captura PlanningSnapshot imutável e executa o OptimizerPort determinístico para gerar
   * recomendações de alocação de recursos sem alterar a Trip diretamente (Human-in-the-loop).
   */
  async recommendResourcesForTrip(
    tenantId: string,
    tripId: string,
    dto: RecommendTripResourcesDto = {},
    actorId = 'system',
  ): Promise<{
    snapshotId: string;
    snapshotHash: string;
    feasible: boolean;
    status: 'FEASIBLE' | 'INFEASIBLE';
    infeasibilityReasons: string[];
    recommendations: RecommendationResponseDto[];
  }> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const trip = await this.tripRepository.findTripById(tripId, undefined, client);
      if (!trip) {
        throw new PlanningTripNotFoundError(tripId);
      }

      const [stops, passengers, driversList, vehiclesList] = await Promise.all([
        this.tripRepository.listStops(trip.id, client),
        this.tripRepository.listPassengers(trip.id, client),
        this.workforceRepository.listDrivers({ status: 'ACTIVE', limit: 100 }, client),
        this.vehicleRepository.list({ status: 'ACTIVE', operationalStatus: 'AVAILABLE', limit: 100 }, client),
      ]);

      // Carrega documentos completos de cada motorista e veículo para avaliação rigorosa
      const fullDrivers = [];
      for (const d of driversList.items) {
        const full = await this.workforceRepository.findDriverById(d.id, client);
        if (full) fullDrivers.push(full);
      }
      const fullVehicles = [];
      for (const v of vehiclesList.items) {
        const full = await this.vehicleRepository.findById(v.id, client);
        if (full) fullVehicles.push(full);
      }

      const capacityCalc = SegmentCapacityCalculator.calculate(stops, passengers, 0);
      const requiredCapacity = Math.max(1, capacityCalc.maxPlannedOccupancy);

      // Identifica motoristas e veículos ocupados na janela da viagem
      const busyDriverIds = new Set<string>();
      for (const d of fullDrivers) {
        const overlaps = await this.tripRepository.findOverlappingConfirmedTripsForDriver(
          d.id,
          trip.id,
          trip.plannedStartAt,
          trip.plannedEndAt,
          client,
        );
        if (overlaps.length > 0) busyDriverIds.add(d.id);
      }

      const busyVehicleIds = new Set<string>();
      for (const v of fullVehicles) {
        const overlaps = await this.tripRepository.findOverlappingConfirmedTripsForVehicle(
          v.id,
          trip.id,
          trip.plannedStartAt,
          trip.plannedEndAt,
          client,
        );
        if (overlaps.length > 0) busyVehicleIds.add(v.id);
      }

      const now = new Date();
      const snapshot = PlanningSnapshot.create({
        tenantId,
        createdBy: toUuidOrNull(actorId) ?? undefined,
        now,
        inputPayload: {
          tripId: trip.id,
          tripVersion: trip.version,
          plannedStartAt: trip.plannedStartAt.toISOString(),
          plannedEndAt: trip.plannedEndAt.toISOString(),
          requiredCapacity,
          candidateDriverIds: fullDrivers.map((d) => d.id),
          candidateVehicleIds: fullVehicles.map((v) => v.id),
          busyDriverIds: [...busyDriverIds],
          busyVehicleIds: [...busyVehicleIds],
        },
      });
      await this.planningRepository.saveSnapshot(snapshot, client);

      const output = this.optimizer.recommendResourcesForTrip({
        tenantId,
        tripId: trip.id,
        tripVersion: trip.version,
        plannedStartAt: trip.plannedStartAt,
        requiredCapacity,
        candidateDrivers: fullDrivers,
        candidateVehicles: fullVehicles,
        busyDriverIds,
        busyVehicleIds,
        maxAlternatives: dto.maxAlternatives ?? 3,
      });

      const validUntil = new Date(now.getTime() + (dto.validForMinutes ?? 60) * 60_000);
      const savedRecs: OptimizationRecommendation[] = [];

      for (const cand of output.recommendations) {
        const rec = OptimizationRecommendation.create({
          tenantId,
          planningSnapshotId: snapshot.id,
          tripId: trip.id,
          algorithmName: cand.algorithmName,
          algorithmVersion: cand.algorithmVersion,
          validUntil,
          impact: cand.impact as unknown as Record<string, unknown>,
          proposal: cand.proposal as unknown as Record<string, unknown>,
          explanation: cand.explanation,
          now,
        });
        await this.planningRepository.saveRecommendation(rec, client);
        savedRecs.push(rec);

        await this.outboxRepository.append(client, {
          eventId: randomUUID(),
          tenantId,
          aggregateType: 'OptimizationRecommendation',
          aggregateId: rec.id,
          aggregateVersion: rec.version,
          schemaVersion: 1,
          occurredAt: now,
          eventType: 'OptimizationRecommendationGenerated',
          payload: toIntegrationPayload({
            recommendationId: rec.id,
            snapshotId: snapshot.id,
            tripId: trip.id,
            algorithmName: rec.algorithmName,
            proposal: rec.proposal,
          }),
        });
      }

      await client.query(
        `INSERT INTO audit.audit_records (
           tenant_id, actor_type, actor_id, action, resource_type, resource_id, after_state
         ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
        [
          tenantId,
          'USER',
          toUuidOrNull(actorId),
          'OPTIMIZATION_RUN_COMPLETED',
          'PlanningSnapshot',
          snapshot.id,
          JSON.stringify({
            tripId: trip.id,
            feasible: output.feasible,
            recommendationCount: savedRecs.length,
            infeasibilityReasons: output.infeasibilityReasons,
          }),
        ],
      );

      return {
        snapshotId: snapshot.id,
        snapshotHash: snapshot.inputHash,
        feasible: output.feasible,
        status: output.status,
        infeasibilityReasons: output.infeasibilityReasons,
        recommendations: savedRecs.map((r) => this.toRecommendationDto(r)),
      };
    });
  }

  async startReview(
    tenantId: string,
    recommendationId: string,
    actorId = 'system',
  ): Promise<RecommendationResponseDto> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const rec = await this.planningRepository.findRecommendationById(recommendationId, client);
      if (!rec) {
        throw new RecommendationNotFoundError(recommendationId);
      }
      rec.startReview(toUuidOrNull(actorId) ?? undefined);
      await this.planningRepository.saveRecommendation(rec, client);
      return this.toRecommendationDto(rec);
    });
  }

  async rejectRecommendation(
    tenantId: string,
    recommendationId: string,
    dto: RejectRecommendationDto,
    actorId = 'system',
  ): Promise<RecommendationResponseDto> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const rec = await this.planningRepository.findRecommendationById(recommendationId, client);
      if (!rec) {
        throw new RecommendationNotFoundError(recommendationId);
      }

      const now = new Date();
      rec.reject(toUuidOrNull(actorId) ?? undefined, dto.reason, now);
      await this.planningRepository.saveRecommendation(rec, client);

      await this.outboxRepository.append(client, {
        eventId: randomUUID(),
        tenantId,
        aggregateType: 'OptimizationRecommendation',
        aggregateId: rec.id,
        aggregateVersion: rec.version,
        schemaVersion: 1,
        occurredAt: now,
        eventType: 'OptimizationRecommendationRejected',
        payload: toIntegrationPayload({
          recommendationId: rec.id,
          tripId: rec.tripId,
          reason: rec.reviewReason,
        }),
      });

      await client.query(
        `INSERT INTO audit.audit_records (
           tenant_id, actor_type, actor_id, action, resource_type, resource_id, after_state
         ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
        [
          tenantId,
          'USER',
          toUuidOrNull(actorId),
          'RECOMMENDATION_REJECTED',
          'OptimizationRecommendation',
          rec.id,
          JSON.stringify({ status: rec.status, reason: rec.reviewReason }),
        ],
      );

      return this.toRecommendationDto(rec);
    });
  }

  /**
   * Aprova human-in-the-loop e revalida invariantes + versão da viagem antes de aplicar.
   * Se o estado mudou ou expirou, persiste STALE sem mutar a Trip e lança StaleRecommendationError.
   */
  async approveAndApplyRecommendation(
    tenantId: string,
    recommendationId: string,
    dto: ApproveRecommendationDto = {},
    actorId = 'system',
    atDate: Date = new Date(),
  ): Promise<{
    recommendation: RecommendationResponseDto;
    application: RecommendationApplicationRecord;
  }> {
    let outcomeError: Error | null = null;

    const result = await this.withTenantTransaction(tenantId, async (client) => {
      const rec = await this.planningRepository.findRecommendationById(recommendationId, client);
      if (!rec) {
        throw new RecommendationNotFoundError(recommendationId);
      }

      const proposal = rec.proposal as unknown as ResourceAssignmentProposal;
      const actorUuid = toUuidOrNull(actorId) ?? undefined;

      // 1. Checagem de expiração da recomendação -> STALE
      if (rec.isExpired(atDate)) {
        const staleReason = 'Recommendation validUntil window has elapsed';
        rec.markStale(staleReason, atDate);
        await this.planningRepository.saveRecommendation(rec, client);

        const appRecord: RecommendationApplicationRecord = {
          id: randomUUID(),
          tenantId,
          recommendationId: rec.id,
          targetTripId: proposal.tripId,
          status: 'STALE',
          attemptedAt: atDate,
          appliedBy: actorUuid,
          failureReason: staleReason,
        };
        await this.planningRepository.saveRecommendationApplication(appRecord, client);
        outcomeError = new StaleRecommendationError(rec.id, staleReason);
        return { recommendation: this.toRecommendationDto(rec), application: appRecord };
      }

      // 2. Valida estado atual da Trip (expectedTripVersion)
      const trip = await this.tripRepository.findTripById(proposal.tripId, undefined, client);
      if (!trip) {
        const reason = `Target trip ${proposal.tripId} no longer exists`;
        rec.markStale(reason, atDate);
        await this.planningRepository.saveRecommendation(rec, client);
        const appRecord: RecommendationApplicationRecord = {
          id: randomUUID(),
          tenantId,
          recommendationId: rec.id,
          status: 'STALE',
          attemptedAt: atDate,
          appliedBy: actorUuid,
          failureReason: reason,
        };
        await this.planningRepository.saveRecommendationApplication(appRecord, client);
        outcomeError = new StaleRecommendationError(rec.id, reason);
        return { recommendation: this.toRecommendationDto(rec), application: appRecord };
      }

      if (trip.version !== proposal.expectedTripVersion) {
        const reason = `Trip version changed from ${proposal.expectedTripVersion} to ${trip.version}`;
        rec.markStale(reason, atDate);
        await this.planningRepository.saveRecommendation(rec, client);
        const appRecord: RecommendationApplicationRecord = {
          id: randomUUID(),
          tenantId,
          recommendationId: rec.id,
          targetTripId: trip.id,
          status: 'STALE',
          attemptedAt: atDate,
          appliedBy: actorUuid,
          failureReason: reason,
        };
        await this.planningRepository.saveRecommendationApplication(appRecord, client);

        await client.query(
          `INSERT INTO audit.audit_records (
             tenant_id, actor_type, actor_id, action, resource_type, resource_id, after_state
           ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
          [
            tenantId,
            'USER',
            actorUuid ?? null,
            'RECOMMENDATION_STALE',
            'OptimizationRecommendation',
            rec.id,
            JSON.stringify({ tripId: trip.id, reason }),
          ],
        );

        outcomeError = new StaleRecommendationError(rec.id, reason);
        return { recommendation: this.toRecommendationDto(rec), application: appRecord };
      }

      // 3. Aprova e revalida elegibilidade e capacidade no domínio antes de mutar Trip
      rec.approve(actorUuid, dto.reviewReason, atDate);

      const [driver, vehicle, stops, passengers] = await Promise.all([
        this.workforceRepository.findDriverById(proposal.driverId, client),
        this.vehicleRepository.findById(proposal.vehicleId, client),
        this.tripRepository.listStops(trip.id, client),
        this.tripRepository.listPassengers(trip.id, client),
      ]);

      if (!driver || !vehicle) {
        const failReason = !driver ? 'Recommended driver not found' : 'Recommended vehicle not found';
        rec.markFailedApplication(failReason, atDate);
        await this.planningRepository.saveRecommendation(rec, client);
        const appRecord: RecommendationApplicationRecord = {
          id: randomUUID(),
          tenantId,
          recommendationId: rec.id,
          targetTripId: trip.id,
          status: 'FAILED',
          attemptedAt: atDate,
          appliedBy: actorUuid,
          failureReason: failReason,
        };
        await this.planningRepository.saveRecommendationApplication(appRecord, client);
        outcomeError = new RecommendationApplicationFailedError(rec.id, failReason);
        return { recommendation: this.toRecommendationDto(rec), application: appRecord };
      }

      const eligibility = EligibilityService.evaluatePair(driver, vehicle, trip.plannedStartAt);
      const capacityCalc = SegmentCapacityCalculator.calculate(stops, passengers, vehicle.capacity);

      if (!eligibility.isEligible || !capacityCalc.valid) {
        const failReason = !eligibility.isEligible
          ? `Revalidation failed (eligibility): ${eligibility.reasons.join(', ')}`
          : 'Revalidation failed (capacity exceeded)';
        rec.markFailedApplication(failReason, atDate);
        await this.planningRepository.saveRecommendation(rec, client);
        const appRecord: RecommendationApplicationRecord = {
          id: randomUUID(),
          tenantId,
          recommendationId: rec.id,
          targetTripId: trip.id,
          status: 'FAILED',
          attemptedAt: atDate,
          appliedBy: actorUuid,
          failureReason: failReason,
        };
        await this.planningRepository.saveRecommendationApplication(appRecord, client);
        outcomeError = new RecommendationApplicationFailedError(rec.id, failReason);
        return { recommendation: this.toRecommendationDto(rec), application: appRecord };
      }

      // 4. Aplica atribuições preservando histórico de assignments
      const prevDriverAssign = await this.tripRepository.findActiveDriverAssignment(trip.id, client);
      if (prevDriverAssign) {
        prevDriverAssign.markReplaced(atDate);
        await this.tripRepository.saveDriverAssignment(prevDriverAssign, client);
      }

      const prevVehicleAssign = await this.tripRepository.findActiveVehicleAssignment(trip.id, client);
      if (prevVehicleAssign) {
        prevVehicleAssign.markReplaced(atDate);
        await this.tripRepository.saveVehicleAssignment(prevVehicleAssign, client);
      }

      const newDriverAssign = DriverAssignment.create({
        tenantId,
        tripId: trip.id,
        driverId: driver.id,
        eligibilitySnapshot: {
          isEligible: true,
          licenseCategory: driver.licenseCategory,
          recommendationId: rec.id,
        },
        assignedBy: actorUuid,
        reason: `Applied optimization recommendation ${rec.id}`,
        now: atDate,
      });

      const newVehicleAssign = VehicleAssignment.create({
        tenantId,
        tripId: trip.id,
        vehicleId: vehicle.id,
        capacitySnapshot: vehicle.capacity,
        assignedBy: actorUuid,
        reason: `Applied optimization recommendation ${rec.id}`,
        now: atDate,
      });

      trip.setCurrentDriverAssignment(newDriverAssign.id, atDate);
      trip.setCurrentVehicleAssignment(newVehicleAssign.id, atDate);

      await this.tripRepository.saveDriverAssignment(newDriverAssign, client);
      await this.tripRepository.saveVehicleAssignment(newVehicleAssign, client);
      await this.tripRepository.saveTrip(trip, client);
      await this.tripRepository.replaceSegmentCapacities(
        tenantId,
        trip.id,
        capacityCalc.segments,
        client,
      );

      rec.markApplied(atDate);
      await this.planningRepository.saveRecommendation(rec, client);

      const appRecord: RecommendationApplicationRecord = {
        id: randomUUID(),
        tenantId,
        recommendationId: rec.id,
        targetTripId: trip.id,
        status: 'SUCCEEDED',
        attemptedAt: atDate,
        appliedBy: actorUuid,
      };
      await this.planningRepository.saveRecommendationApplication(appRecord, client);

      await this.outboxRepository.append(client, {
        eventId: randomUUID(),
        tenantId,
        aggregateType: 'OptimizationRecommendation',
        aggregateId: rec.id,
        aggregateVersion: rec.version,
        schemaVersion: 1,
        occurredAt: atDate,
        eventType: 'OptimizationRecommendationApplied',
        payload: toIntegrationPayload({
          recommendationId: rec.id,
          tripId: trip.id,
          driverId: driver.id,
          vehicleId: vehicle.id,
        }),
      });

      await client.query(
        `INSERT INTO audit.audit_records (
           tenant_id, actor_type, actor_id, action, resource_type, resource_id, after_state
         ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
        [
          tenantId,
          'USER',
          actorUuid ?? null,
          'RECOMMENDATION_APPLIED',
          'OptimizationRecommendation',
          rec.id,
          JSON.stringify({
            tripId: trip.id,
            driverId: driver.id,
            vehicleId: vehicle.id,
            applicationId: appRecord.id,
          }),
        ],
      );

      return { recommendation: this.toRecommendationDto(rec), application: appRecord };
    });

    if (outcomeError) {
      throw outcomeError;
    }

    return result;
  }

  async findRecommendationById(
    tenantId: string,
    id: string,
  ): Promise<RecommendationResponseDto> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const rec = await this.planningRepository.findRecommendationById(id, client);
      if (!rec) {
        throw new RecommendationNotFoundError(id);
      }
      return this.toRecommendationDto(rec);
    });
  }

  async listRecommendations(
    tenantId: string,
    filter?: ListRecommendationsFilter,
  ): Promise<{ items: RecommendationResponseDto[]; total: number }> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const res = await this.planningRepository.listRecommendations(filter, client);
      return {
        items: res.items.map((r) => this.toRecommendationDto(r)),
        total: res.total,
      };
    });
  }

  /**
   * Constrói a timeline operacional consolidada da viagem ordenando cronologicamente
   * marcos da viagem, paradas, alocações de motorista/veículo, planos de rota e recomendações.
   */
  async getTripTimeline(tenantId: string, tripId: string): Promise<TripTimelineEntryDto[]> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const trip = await this.tripRepository.findTripById(tripId, undefined, client);
      if (!trip) {
        throw new PlanningTripNotFoundError(tripId);
      }

      const [stops, driverAssignments, vehicleAssignments, routePlans, recList] =
        await Promise.all([
          this.tripRepository.listStops(trip.id, client),
          this.tripRepository.listDriverAssignments(trip.id, client),
          this.tripRepository.listVehicleAssignments(trip.id, client),
          this.planningRepository.listRoutePlans(trip.id, client),
          this.planningRepository.listRecommendations({ tripId: trip.id, limit: 100 }, client),
        ]);

      const entries: TripTimelineEntryDto[] = [];

      entries.push({
        category: 'TRIP',
        occurredAt: trip.createdAt.toISOString(),
        title: `Trip planned (${trip.status})`,
        details: {
          tripId: trip.id,
          plannedStartAt: trip.plannedStartAt.toISOString(),
          plannedEndAt: trip.plannedEndAt.toISOString(),
        },
      });

      if (trip.actualStartAt) {
        entries.push({
          category: 'TRIP',
          occurredAt: trip.actualStartAt.toISOString(),
          title: 'Trip dispatched',
          details: { tripId: trip.id },
        });
      }

      if (trip.actualEndAt) {
        entries.push({
          category: 'TRIP',
          occurredAt: trip.actualEndAt.toISOString(),
          title: `Trip ended (${trip.status})`,
          details: { tripId: trip.id, status: trip.status },
        });
      }

      for (const stop of stops) {
        if (stop.actualArrivalAt) {
          entries.push({
            category: 'STOP',
            occurredAt: stop.actualArrivalAt.toISOString(),
            title: `Stop #${stop.sequenceNo} (${stop.status})`,
            details: { stopId: stop.id, stopType: stop.stopType, status: stop.status },
          });
        }
      }

      for (const da of driverAssignments) {
        entries.push({
          category: 'DRIVER_ASSIGNMENT',
          occurredAt: da.effectiveFrom.toISOString(),
          title: `Driver assigned (${da.status})`,
          details: { assignmentId: da.id, driverId: da.driverId, status: da.status },
        });
      }

      for (const va of vehicleAssignments) {
        entries.push({
          category: 'VEHICLE_ASSIGNMENT',
          occurredAt: va.effectiveFrom.toISOString(),
          title: `Vehicle assigned (${va.status})`,
          details: {
            assignmentId: va.id,
            vehicleId: va.vehicleId,
            capacitySnapshot: va.capacitySnapshot,
            status: va.status,
          },
        });
      }

      for (const rp of routePlans) {
        entries.push({
          category: 'ROUTE_PLAN',
          occurredAt: rp.generatedAt.toISOString(),
          title: `Route plan generated (${rp.status})`,
          details: {
            routePlanId: rp.id,
            provider: rp.provider,
            distanceMeters: rp.distanceMeters,
            durationSeconds: rp.durationSeconds,
          },
        });
      }

      for (const rec of recList.items) {
        entries.push({
          category: 'RECOMMENDATION',
          occurredAt: rec.createdAt.toISOString(),
          title: `Optimization recommendation (${rec.status})`,
          details: {
            recommendationId: rec.id,
            algorithmName: rec.algorithmName,
            status: rec.status,
          },
        });
      }

      entries.sort(
        (a, b) => new Date(a.occurredAt).getTime() - new Date(b.occurredAt).getTime(),
      );

      return entries;
    });
  }

  private toRoutePlanDto(plan: RoutePlan): RoutePlanResponseDto {
    return {
      id: plan.id,
      tripId: plan.tripId,
      provider: plan.provider,
      providerRouteRef: plan.providerRouteRef,
      generatedAt: plan.generatedAt.toISOString(),
      distanceMeters: plan.distanceMeters,
      durationSeconds: plan.durationSeconds,
      geometry: plan.geometry,
      status: plan.status,
      metadata: plan.metadata,
    };
  }

  private toRecommendationDto(rec: OptimizationRecommendation): RecommendationResponseDto {
    return {
      id: rec.id,
      tenantId: rec.tenantId,
      planningSnapshotId: rec.planningSnapshotId,
      tripId: rec.tripId,
      algorithmName: rec.algorithmName,
      algorithmVersion: rec.algorithmVersion,
      status: rec.status,
      validUntil: rec.validUntil?.toISOString(),
      impact: rec.impact,
      proposal: rec.proposal,
      explanation: rec.explanation,
      reviewedBy: rec.reviewedBy,
      reviewedAt: rec.reviewedAt?.toISOString(),
      reviewReason: rec.reviewReason,
      version: rec.version,
      createdAt: rec.createdAt.toISOString(),
      updatedAt: rec.updatedAt.toISOString(),
    };
  }
}
