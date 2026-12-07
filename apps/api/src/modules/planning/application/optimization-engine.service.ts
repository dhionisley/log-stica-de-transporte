import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { POSTGRES_POOL } from '../../../common/database/database.module';
import { PostgresOutboxRepository } from '../../outbox/infrastructure/postgres-outbox.repository';
import {
  TRIP_REPOSITORY_TOKEN,
  type ITripRepository,
} from '../../trips/domain/trip.repository';
import { TripStop } from '../../trips/domain/trip-stop.entity';
import { TripPassenger } from '../../trips/domain/trip-passenger.entity';
import type {
  TripPassengerStatus,
  TripStopStatus,
  TripStopType,
} from '../../trips/domain/trip.types';
import {
  WORKFORCE_REPOSITORY_TOKEN,
  type IWorkforceRepository,
} from '../../workforce/domain/workforce.repository';
import { Driver } from '../../workforce/domain/driver.entity';
import { DriverDocument } from '../../workforce/domain/driver-document.entity';
import type {
  DriverDocumentStatus,
  DriverLicenseCategory,
  DriverStatus,
} from '../../workforce/domain/driver.types';
import {
  VEHICLE_REPOSITORY_TOKEN,
  type IVehicleRepository,
} from '../../fleet/domain/vehicle.repository';
import { Vehicle } from '../../fleet/domain/vehicle.entity';
import { VehicleDocument } from '../../fleet/domain/vehicle-document.entity';
import type {
  DocumentStatus,
  OperationalStatus,
  VehicleCategory,
  VehicleStatus,
} from '../../fleet/domain/vehicle.types';
import { PlanningSnapshot } from '../domain/planning-snapshot.entity';
import { OptimizationRecommendation } from '../domain/optimization-recommendation.entity';
import { OptimizationPolicy } from '../domain/optimization-policy.entity';
import {
  OptimizationRun,
  type OptimizationDataQuality,
  type OptimizationMode,
  type OptimizationRunStatus,
} from '../domain/optimization-run.entity';
import {
  TravelTimeMatrix,
  type MatrixPoint,
} from '../domain/travel-time-matrix.entity';
import {
  type IPlanningRepository,
  PLANNING_REPOSITORY_TOKEN,
} from '../domain/planning.repository';
import {
  type IOptimizationGovernanceRepository,
  OPTIMIZATION_GOVERNANCE_REPOSITORY_TOKEN,
} from '../domain/optimization-governance.repository';
import {
  type IRoutingProviderPort,
  ROUTING_PROVIDER_PORT_TOKEN,
} from '../domain/routing-provider.port';
import {
  type IOptimizationEnginePort,
  OPTIMIZATION_ENGINE_PORT_TOKEN,
} from '../domain/optimization-engine.port';
import { toIntegrationPayload } from '../domain/planning.events';
import { PlanningTripNotFoundError } from './planning-management.service';

export interface RunOptimizationDto {
  tripId: string;
  mode: OptimizationMode;
  policyName?: string;
  seed?: number;
  maxRuntimeMs?: number;
  maxAlternatives?: number;
  validForMinutes?: number;
  brokenVehicleId?: string;
}

export interface OptimizationRunResponseDto {
  id: string;
  tenantId: string;
  planningSnapshotId: string;
  snapshotHash: string;
  policyId?: string;
  policyVersion: number;
  mode: OptimizationMode;
  algorithmName: string;
  algorithmVersion: string;
  seed: number;
  travelTimeMatrixId?: string;
  maxRuntimeMs: number;
  solveDurationMs: number;
  status: OptimizationRunStatus;
  feasible: boolean;
  infeasibilityReasons: string[];
  dataQuality: OptimizationDataQuality;
  resultHash: string;
  recommendations: Array<{
    id: string;
    status: string;
    policyVersion?: number;
    confidence?: number;
    proposal: Record<string, unknown>;
    impact: Record<string, unknown>;
    explanation?: string;
    validUntil?: string;
  }>;
  createdAt: string;
}

export interface ReproduceRunResponseDto {
  originalRunId: string;
  reproducedStatus: OptimizationRunStatus;
  originalResultHash: string;
  reproducedResultHash: string;
  deterministicMatch: boolean;
  recommendationsCount: number;
}

export class OptimizationRunNotFoundError extends Error {
  constructor(id: string) {
    super(`Optimization run not found: ${id}`);
    this.name = 'OptimizationRunNotFoundError';
  }
}

interface SerializedSnapshotPayload {
  trip: {
    tripId: string;
    tripVersion: number;
    tripStatus: string;
    plannedStartAt: string;
    plannedEndAt: string;
    currentDriverId?: string;
    currentVehicleId?: string;
    currentVehicleCapacity?: number;
    brokenVehicleId?: string;
    stops: Array<{
      id: string;
      sequenceNo: number;
      stopType: TripStopType;
      latitude: number;
      longitude: number;
      status: TripStopStatus;
    }>;
    passengers: Array<{
      id: string;
      employeeId: string;
      pickupStopId: string;
      dropoffStopId: string;
      status: TripPassengerStatus;
      seatUnits: number;
    }>;
  };
  candidateDrivers: Array<{
    id: string;
    personId: string;
    licenseCategory: DriverLicenseCategory;
    licenseExpiresAt: string;
    status: DriverStatus;
    documents: Array<{
      id: string;
      documentType: string;
      expiresAt?: string;
      status: DriverDocumentStatus;
    }>;
  }>;
  candidateVehicles: Array<{
    id: string;
    fleetCode: string;
    plate: string;
    plateNormalized: string;
    category: VehicleCategory;
    capacity: number;
    status: VehicleStatus;
    operationalStatus: OperationalStatus;
    documents: Array<{
      id: string;
      documentType: string;
      expiresAt?: string;
      status: DocumentStatus;
    }>;
  }>;
  busyDriverIds: string[];
  busyVehicleIds: string[];
  maxAlternatives: number;
}

function toUuidOrNull(val?: string | null): string | null {
  if (!val) return null;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val)
    ? val
    : null;
}

@Injectable()
export class OptimizationEngineService {
  constructor(
    @Inject(POSTGRES_POOL)
    private readonly pool: Pool,
    @Inject(PLANNING_REPOSITORY_TOKEN)
    private readonly planningRepository: IPlanningRepository,
    @Inject(OPTIMIZATION_GOVERNANCE_REPOSITORY_TOKEN)
    private readonly governanceRepository: IOptimizationGovernanceRepository,
    @Inject(TRIP_REPOSITORY_TOKEN)
    private readonly tripRepository: ITripRepository,
    @Inject(WORKFORCE_REPOSITORY_TOKEN)
    private readonly workforceRepository: IWorkforceRepository,
    @Inject(VEHICLE_REPOSITORY_TOKEN)
    private readonly vehicleRepository: IVehicleRepository,
    @Inject(ROUTING_PROVIDER_PORT_TOKEN)
    private readonly routingProvider: IRoutingProviderPort,
    @Inject(OPTIMIZATION_ENGINE_PORT_TOKEN)
    private readonly solver: IOptimizationEnginePort,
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
   * Executa uma rodada completa do Optimization Engine (OPT-01..OPT-10).
   * Captura PlanningSnapshot minimizado (sem PII), resolve política ativa e matriz de tempo,
   * invoca o solver e persiste OptimizationRun + OptimizationRecommendations sem mutar Trip.
   */
  async runOptimization(
    tenantId: string,
    dto: RunOptimizationDto,
    actorId = 'system',
    atDate: Date = new Date(),
  ): Promise<OptimizationRunResponseDto> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const trip = await this.tripRepository.findTripById(dto.tripId, undefined, client);
      if (!trip) {
        throw new PlanningTripNotFoundError(dto.tripId);
      }

      const [stops, passengers, activeDriverAssign, activeVehicleAssign, driversList, vehiclesList] =
        await Promise.all([
          this.tripRepository.listStops(trip.id, client),
          this.tripRepository.listPassengers(trip.id, client),
          this.tripRepository.findActiveDriverAssignment(trip.id, client),
          this.tripRepository.findActiveVehicleAssignment(trip.id, client),
          this.workforceRepository.listDrivers({ status: 'ACTIVE', limit: 100 }, client),
          this.vehicleRepository.list({ status: 'ACTIVE', limit: 100 }, client),
        ]);

      const fullDrivers: Driver[] = [];
      for (const d of driversList.items) {
        const full = await this.workforceRepository.findDriverById(d.id, client);
        if (full) fullDrivers.push(full);
      }

      const fullVehicles: Vehicle[] = [];
      for (const v of vehiclesList.items) {
        const full = await this.vehicleRepository.findById(v.id, client);
        if (full) fullVehicles.push(full);
      }

      // Identifica conflitos temporais com outras viagens confirmadas/em curso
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

      // Carrega política ativa ou cria instância padrão em memória (version=1)
      const persistedPolicy = await this.governanceRepository.findActivePolicy(
        dto.policyName ?? 'DEFAULT',
        client,
      );
      const policy =
        persistedPolicy ??
        OptimizationPolicy.create({
          tenantId,
          policyName: dto.policyName ?? 'DEFAULT',
          policyVersion: 1,
          isActive: true,
          now: atDate,
        });

      // Calcula ou reaproveita TravelTimeMatrix das paradas (OPT-08)
      let matrix: TravelTimeMatrix | undefined;
      if (stops.length >= 2) {
        const points: MatrixPoint[] = stops.map((s) => ({
          pointId: s.id,
          latitude: s.point.latitude,
          longitude: s.point.longitude,
        }));
        const hash = TravelTimeMatrix.computeInputHash(
          points,
          this.routingProvider.providerName,
          'ESTIMATED_GEODESIC',
        );
        const cached = await this.governanceRepository.findLatestTravelTimeMatrixByHash(
          hash,
          client,
        );
        if (cached && cached.isFresh(atDate)) {
          matrix = cached;
        } else {
          const computed = await this.routingProvider.computeMatrix(points);
          matrix = TravelTimeMatrix.create({
            tenantId,
            points,
            provider: computed.provider,
            trafficContext: computed.trafficContext,
            entries: computed.entries,
            ttlSeconds: 900,
            now: atDate,
          });
          await this.governanceRepository.saveTravelTimeMatrix(matrix, client);
        }
      }

      const currentVehicle = activeVehicleAssign
        ? fullVehicles.find((v) => v.id === activeVehicleAssign.vehicleId)
        : undefined;

      const maxAlternatives = dto.maxAlternatives ?? 3;
      const seed = dto.seed ?? 42;
      const maxRuntimeMs = dto.maxRuntimeMs ?? policy.defaultTimeBudgetMs;

      // Snapshot imutável e minimizado (sem PII pessoal - Seção 32)
      const serializedPayload: SerializedSnapshotPayload = {
        trip: {
          tripId: trip.id,
          tripVersion: trip.version,
          tripStatus: trip.status,
          plannedStartAt: trip.plannedStartAt.toISOString(),
          plannedEndAt: trip.plannedEndAt.toISOString(),
          currentDriverId: activeDriverAssign?.driverId,
          currentVehicleId: activeVehicleAssign?.vehicleId,
          currentVehicleCapacity: currentVehicle?.capacity,
          brokenVehicleId: dto.brokenVehicleId,
          stops: stops.map((s) => ({
            id: s.id,
            sequenceNo: s.sequenceNo,
            stopType: s.stopType,
            latitude: s.point.latitude,
            longitude: s.point.longitude,
            status: s.status,
          })),
          passengers: passengers.map((p) => ({
            id: p.id,
            employeeId: p.employeeId,
            pickupStopId: p.pickupStopId,
            dropoffStopId: p.dropoffStopId,
            status: p.status,
            seatUnits: p.seatUnits,
          })),
        },
        candidateDrivers: fullDrivers.map((d) => ({
          id: d.id,
          personId: d.personId,
          licenseCategory: d.licenseCategory,
          licenseExpiresAt: d.licenseExpiresAt.toISOString(),
          status: d.status,
          documents: d.driverDocuments.map((doc) => ({
            id: doc.id,
            documentType: doc.documentType,
            expiresAt: doc.expiresAt?.toISOString(),
            status: doc.status,
          })),
        })),
        candidateVehicles: fullVehicles.map((v) => ({
          id: v.id,
          fleetCode: v.fleetCode,
          plate: v.plate,
          plateNormalized: v.plateNormalized,
          category: v.category,
          capacity: v.capacity,
          status: v.status,
          operationalStatus: v.operationalStatus,
          documents: v.vehicleDocuments.map((doc) => ({
            id: doc.id,
            documentType: doc.documentType,
            expiresAt: doc.expiresAt?.toISOString(),
            status: doc.status,
          })),
        })),
        busyDriverIds: [...busyDriverIds].sort(),
        busyVehicleIds: [...busyVehicleIds].sort(),
        maxAlternatives,
      };

      const snapshot = PlanningSnapshot.create({
        tenantId,
        createdBy: toUuidOrNull(actorId) ?? undefined,
        now: atDate,
        inputPayload: serializedPayload as unknown as Record<string, unknown>,
      });
      await this.planningRepository.saveSnapshot(snapshot, client);

      // Execução do solver puro (nunca muta Trip)
      const solveOutput = this.solver.solve({
        tenantId,
        mode: dto.mode,
        policy,
        trip: {
          tripId: trip.id,
          tripVersion: trip.version,
          tripStatus: trip.status,
          plannedStartAt: trip.plannedStartAt,
          plannedEndAt: trip.plannedEndAt,
          stops,
          passengers,
          currentDriverId: activeDriverAssign?.driverId,
          currentVehicleId: activeVehicleAssign?.vehicleId,
          currentVehicleCapacity: currentVehicle?.capacity,
          brokenVehicleId: dto.brokenVehicleId,
        },
        candidateDrivers: fullDrivers,
        candidateVehicles: fullVehicles,
        busyDriverIds,
        busyVehicleIds,
        travelTimeMatrix: matrix,
        matrixFresh: matrix ? matrix.isFresh(atDate) : false,
        seed,
        maxRuntimeMs,
        maxAlternatives,
      });

      const run = OptimizationRun.create({
        tenantId,
        planningSnapshotId: snapshot.id,
        policyId: persistedPolicy?.id,
        policyVersion: policy.policyVersion,
        mode: dto.mode,
        algorithmName: solveOutput.algorithmName,
        algorithmVersion: solveOutput.algorithmVersion,
        seed: solveOutput.seed,
        travelTimeMatrixId: matrix?.id,
        maxRuntimeMs,
        solveDurationMs: solveOutput.solveDurationMs,
        status: solveOutput.status,
        infeasibilityReasons: solveOutput.infeasibilityReasons,
        dataQuality: solveOutput.dataQuality,
        summary: {
          resultHash: solveOutput.resultHash,
          recommendationsCount: solveOutput.recommendations.length,
          overrideRequiredReasons: solveOutput.overrideRequiredReasons,
        },
        createdBy: toUuidOrNull(actorId) ?? undefined,
        now: atDate,
      });
      await this.governanceRepository.saveOptimizationRun(run, client);

      const validUntil = new Date(atDate.getTime() + (dto.validForMinutes ?? 60) * 60_000);
      const savedRecs: OptimizationRecommendation[] = [];

      for (const recCand of solveOutput.recommendations) {
        const rec = OptimizationRecommendation.create({
          tenantId,
          planningSnapshotId: snapshot.id,
          optimizationRunId: run.id,
          policyVersion: recCand.policyVersion,
          tripId: trip.id,
          algorithmName: recCand.algorithmName,
          algorithmVersion: recCand.algorithmVersion,
          validUntil,
          impact: recCand.impact as unknown as Record<string, unknown>,
          proposal: recCand.proposal as unknown as Record<string, unknown>,
          dataQuality: solveOutput.dataQuality as unknown as Record<string, unknown>,
          confidence: recCand.confidence,
          explanation: recCand.explanation,
          now: atDate,
        });
        await this.planningRepository.saveRecommendation(rec, client);
        savedRecs.push(rec);
      }

      await this.outboxRepository.append(client, {
        eventId: randomUUID(),
        tenantId,
        aggregateType: 'OptimizationRun',
        aggregateId: run.id,
        aggregateVersion: 1,
        schemaVersion: 1,
        occurredAt: atDate,
        eventType: 'OptimizationRunCompleted',
        payload: toIntegrationPayload({
          runId: run.id,
          snapshotId: snapshot.id,
          tripId: trip.id,
          mode: run.mode,
          status: run.status,
          policyVersion: run.policyVersion,
          recommendationCount: savedRecs.length,
          resultHash: solveOutput.resultHash,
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
          'OPTIMIZATION_ENGINE_RUN',
          'OptimizationRun',
          run.id,
          JSON.stringify({
            tripId: trip.id,
            mode: run.mode,
            status: run.status,
            policyVersion: run.policyVersion,
            seed: run.seed,
            recommendationCount: savedRecs.length,
            resultHash: solveOutput.resultHash,
          }),
        ],
      );

      return {
        id: run.id,
        tenantId: run.tenantId,
        planningSnapshotId: snapshot.id,
        snapshotHash: snapshot.inputHash,
        policyId: run.policyId,
        policyVersion: run.policyVersion,
        mode: run.mode,
        algorithmName: run.algorithmName,
        algorithmVersion: run.algorithmVersion,
        seed: run.seed,
        travelTimeMatrixId: run.travelTimeMatrixId,
        maxRuntimeMs: run.maxRuntimeMs,
        solveDurationMs: run.solveDurationMs,
        status: run.status,
        feasible: solveOutput.feasible,
        infeasibilityReasons: run.infeasibilityReasons,
        dataQuality: run.dataQuality,
        resultHash: solveOutput.resultHash,
        recommendations: savedRecs.map((r) => ({
          id: r.id,
          status: r.status,
          policyVersion: r.policyVersion,
          confidence: r.confidence,
          proposal: r.proposal,
          impact: r.impact,
          explanation: r.explanation,
          validUntil: r.validUntil?.toISOString(),
        })),
        createdAt: run.createdAt.toISOString(),
      };
    });
  }

  /**
   * Reproduz uma execução anterior exatamente a partir do PlanningSnapshot imutável,
   * mesma política e mesmo seed, comprovando determinismo (OPT-07).
   */
  async reproduceRun(tenantId: string, runId: string): Promise<ReproduceRunResponseDto> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const run = await this.governanceRepository.findOptimizationRunById(runId, client);
      if (!run) {
        throw new OptimizationRunNotFoundError(runId);
      }

      const snapshot = await this.planningRepository.findSnapshotById(
        run.planningSnapshotId,
        client,
      );
      if (!snapshot) {
        throw new OptimizationRunNotFoundError(runId);
      }

      const policy = run.policyId
        ? await this.governanceRepository.findPolicyById(run.policyId, client)
        : null;
      const effectivePolicy =
        policy ??
        OptimizationPolicy.create({
          tenantId,
          policyName: 'DEFAULT',
          policyVersion: run.policyVersion,
          isActive: true,
          now: run.createdAt,
        });

      const matrix = run.travelTimeMatrixId
        ? await this.governanceRepository.findTravelTimeMatrixById(
            run.travelTimeMatrixId,
            client,
          )
        : undefined;

      const payload = snapshot.inputPayload as unknown as SerializedSnapshotPayload;
      const now = run.createdAt;

      const stops = payload.trip.stops.map((s) =>
        TripStop.reconstitute({
          id: s.id,
          tenantId,
          tripId: payload.trip.tripId,
          sequenceNo: s.sequenceNo,
          stopType: s.stopType,
          locationSnapshot: {},
          point: { latitude: s.latitude, longitude: s.longitude },
          status: s.status,
          version: 1,
          createdAt: now,
          updatedAt: now,
        }),
      );

      const passengers = payload.trip.passengers.map((p) =>
        TripPassenger.reconstitute({
          id: p.id,
          tenantId,
          tripId: payload.trip.tripId,
          employeeId: p.employeeId,
          pickupStopId: p.pickupStopId,
          dropoffStopId: p.dropoffStopId,
          status: p.status,
          seatUnits: p.seatUnits,
          version: 1,
          createdAt: now,
          updatedAt: now,
        }),
      );

      const drivers = payload.candidateDrivers.map((d) =>
        Driver.reconstitute(
          {
            id: d.id,
            tenantId,
            personId: d.personId,
            licenseNumber: 'SNAPSHOT_REDACTED',
            licenseCategory: d.licenseCategory,
            licenseExpiresAt: new Date(d.licenseExpiresAt),
            status: d.status,
            version: 1,
            createdAt: now,
            updatedAt: now,
          },
          d.documents.map((doc) =>
            DriverDocument.reconstitute({
              id: doc.id,
              tenantId,
              driverId: d.id,
              documentType: doc.documentType,
              documentNumber: 'SNAPSHOT_REDACTED',
              expiresAt: doc.expiresAt ? new Date(doc.expiresAt) : undefined,
              status: doc.status,
              metadata: {},
              version: 1,
              createdAt: now,
              updatedAt: now,
            }),
          ),
        ),
      );

      const vehicles = payload.candidateVehicles.map((v) =>
        Vehicle.reconstitute(
          {
            id: v.id,
            tenantId,
            fleetCode: v.fleetCode,
            plate: v.plate,
            plateNormalized: v.plateNormalized,
            category: v.category,
            capacity: v.capacity,
            accessibilityFeatures: [],
            odometerKm: 0,
            status: v.status,
            operationalStatus: v.operationalStatus,
            version: 1,
            createdAt: now,
            updatedAt: now,
          },
          v.documents.map((doc) =>
            VehicleDocument.reconstitute({
              id: doc.id,
              tenantId,
              vehicleId: v.id,
              documentType: doc.documentType,
              documentNumber: 'SNAPSHOT_REDACTED',
              expiresAt: doc.expiresAt ? new Date(doc.expiresAt) : undefined,
              status: doc.status,
              metadata: {},
              version: 1,
              createdAt: now,
              updatedAt: now,
            }),
          ),
        ),
      );

      const reproduced = this.solver.solve({
        tenantId,
        mode: run.mode,
        policy: effectivePolicy,
        trip: {
          tripId: payload.trip.tripId,
          tripVersion: payload.trip.tripVersion,
          tripStatus: payload.trip.tripStatus,
          plannedStartAt: new Date(payload.trip.plannedStartAt),
          plannedEndAt: new Date(payload.trip.plannedEndAt),
          stops,
          passengers,
          currentDriverId: payload.trip.currentDriverId,
          currentVehicleId: payload.trip.currentVehicleId,
          currentVehicleCapacity: payload.trip.currentVehicleCapacity,
          brokenVehicleId: payload.trip.brokenVehicleId,
        },
        candidateDrivers: drivers,
        candidateVehicles: vehicles,
        busyDriverIds: new Set(payload.busyDriverIds),
        busyVehicleIds: new Set(payload.busyVehicleIds),
        travelTimeMatrix: matrix ?? undefined,
        matrixFresh: run.dataQuality.routeMatrixFresh,
        seed: run.seed,
        maxRuntimeMs: run.maxRuntimeMs,
        maxAlternatives: payload.maxAlternatives,
      });

      const originalResultHash = String(run.summary.resultHash ?? '');
      return {
        originalRunId: run.id,
        reproducedStatus: reproduced.status,
        originalResultHash,
        reproducedResultHash: reproduced.resultHash,
        deterministicMatch:
          originalResultHash.length > 0 && originalResultHash === reproduced.resultHash,
        recommendationsCount: reproduced.recommendations.length,
      };
    });
  }

  async getRunById(tenantId: string, runId: string): Promise<OptimizationRun> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const run = await this.governanceRepository.findOptimizationRunById(runId, client);
      if (!run) {
        throw new OptimizationRunNotFoundError(runId);
      }
      return run;
    });
  }
}
