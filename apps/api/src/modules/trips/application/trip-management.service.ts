import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { POSTGRES_POOL } from '../../../common/database/database.module';
import { PostgresOutboxRepository } from '../../outbox/infrastructure/postgres-outbox.repository';
import {
  CLIENT_COMPANY_REPOSITORY_TOKEN,
  type IClientCompanyRepository,
} from '../../clients/domain/client-company.repository';
import {
  WORKFORCE_REPOSITORY_TOKEN,
  type IWorkforceRepository,
} from '../../workforce/domain/workforce.repository';
import {
  VEHICLE_REPOSITORY_TOKEN,
  type IVehicleRepository,
} from '../../fleet/domain/vehicle.repository';
import { EligibilityService } from '../../fleet/domain/eligibility.service';
import {
  Trip,
  type PlanTripPassengerInput,
  type PlanTripStopInput,
} from '../domain/trip.entity';
import type { TripStop } from '../domain/trip-stop.entity';
import type { TripPassenger } from '../domain/trip-passenger.entity';
import { DriverAssignment, VehicleAssignment } from '../domain/trip-assignments.entity';
import { SegmentCapacityCalculator } from '../domain/segment-capacity.calculator';
import {
  type ITripRepository,
  type ListTripsFilter,
  TRIP_REPOSITORY_TOKEN,
} from '../domain/trip.repository';
import {
  type AssignmentStatus,
  type SegmentCapacityProjection,
  type StopPointCoordinates,
  type TripPassengerStatus,
  type TripStatus,
  type TripStopStatus,
  type TripStopType,
  TripConfirmationGuardError,
} from '../domain/trip.types';
import { toIntegrationPayload } from '../domain/trip.events';

export interface PlanTripDto {
  clientCompanyId?: string;
  sourceRequestId?: string;
  plannedStartAt: Date | string;
  plannedEndAt: Date | string;
  driverId?: string;
  vehicleId?: string;
  stops: Array<{
    sequenceNo: number;
    stopType: TripStopType;
    locationSnapshot: Record<string, unknown>;
    point: StopPointCoordinates;
    plannedArrivalAt?: Date | string;
  }>;
  passengers: PlanTripPassengerInput[];
}

export interface AssignResourceDto {
  resourceId: string;
  reason?: string;
}

export interface TripStopResponseDto {
  id: string;
  sequenceNo: number;
  stopType: TripStopType;
  locationSnapshot: Record<string, unknown>;
  point: StopPointCoordinates;
  plannedArrivalAt?: string;
  actualArrivalAt?: string;
  status: TripStopStatus;
  version: number;
}

export interface TripPassengerResponseDto {
  id: string;
  employeeId: string;
  pickupStopId: string;
  dropoffStopId: string;
  status: TripPassengerStatus;
  seatUnits: number;
}

export interface DriverAssignmentResponseDto {
  id: string;
  driverId: string;
  effectiveFrom: string;
  effectiveTo?: string;
  status: AssignmentStatus;
  eligibilitySnapshot: Record<string, unknown>;
  reason?: string;
}

export interface VehicleAssignmentResponseDto {
  id: string;
  vehicleId: string;
  effectiveFrom: string;
  effectiveTo?: string;
  status: AssignmentStatus;
  capacitySnapshot: number;
  reason?: string;
}

export interface TripResponseDto {
  id: string;
  tenantId: string;
  clientCompanyId?: string;
  sourceRequestId?: string;
  status: TripStatus;
  plannedStartAt: string;
  plannedEndAt: string;
  actualStartAt?: string;
  actualEndAt?: string;
  terminationReason?: string;
  cancellationReason?: string;
  currentVehicleAssignmentId?: string;
  currentDriverAssignmentId?: string;
  version: number;
  createdAt: string;
  updatedAt: string;
  stops?: TripStopResponseDto[];
  passengers?: TripPassengerResponseDto[];
  segments?: SegmentCapacityProjection[];
}

export class TripNotFoundError extends Error {
  constructor(id: string) {
    super(`Trip not found: ${id}`);
    this.name = 'TripNotFoundError';
  }
}

export class TripStopNotFoundError extends Error {
  constructor(tripId: string, stopId: string) {
    super(`Stop ${stopId} not found in trip ${tripId}`);
    this.name = 'TripStopNotFoundError';
  }
}

export class TripReferenceNotFoundError extends Error {
  constructor(resource: string, id: string) {
    super(`${resource} not found in tenant: ${id}`);
    this.name = 'TripReferenceNotFoundError';
  }
}

function toUuidOrNull(val?: string | null): string | null {
  if (!val) return null;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val)
    ? val
    : null;
}

@Injectable()
export class TripManagementService {
  constructor(
    @Inject(POSTGRES_POOL)
    private readonly pool: Pool,
    @Inject(TRIP_REPOSITORY_TOKEN)
    private readonly repository: ITripRepository,
    @Inject(CLIENT_COMPANY_REPOSITORY_TOKEN)
    private readonly clientCompanyRepository: IClientCompanyRepository,
    @Inject(WORKFORCE_REPOSITORY_TOKEN)
    private readonly workforceRepository: IWorkforceRepository,
    @Inject(VEHICLE_REPOSITORY_TOKEN)
    private readonly vehicleRepository: IVehicleRepository,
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

  async planTrip(
    tenantId: string,
    dto: PlanTripDto,
    actorId = 'system',
    scopedClientCompanyId?: string,
  ): Promise<TripResponseDto> {
    if (scopedClientCompanyId && dto.clientCompanyId && dto.clientCompanyId !== scopedClientCompanyId) {
      throw new TripReferenceNotFoundError('ClientCompany', dto.clientCompanyId);
    }

    const plannedStartAt =
      typeof dto.plannedStartAt === 'string' ? new Date(dto.plannedStartAt) : dto.plannedStartAt;
    const plannedEndAt =
      typeof dto.plannedEndAt === 'string' ? new Date(dto.plannedEndAt) : dto.plannedEndAt;

    const stopsInput: PlanTripStopInput[] = dto.stops.map((s) => ({
      sequenceNo: s.sequenceNo,
      stopType: s.stopType,
      locationSnapshot: s.locationSnapshot,
      point: s.point,
      plannedArrivalAt:
        s.plannedArrivalAt !== undefined
          ? typeof s.plannedArrivalAt === 'string'
            ? new Date(s.plannedArrivalAt)
            : s.plannedArrivalAt
          : undefined,
    }));

    return this.withTenantTransaction(tenantId, async (client) => {
      const effectiveCompanyId = scopedClientCompanyId ?? dto.clientCompanyId;
      if (effectiveCompanyId) {
        const company = await this.clientCompanyRepository.findById(effectiveCompanyId, client);
        if (!company || company.tenantId !== tenantId) {
          throw new TripReferenceNotFoundError('ClientCompany', effectiveCompanyId);
        }
      }

      for (const p of dto.passengers) {
        const emp = await this.workforceRepository.findEmployeeById(p.employeeId, client);
        if (!emp || emp.tenantId !== tenantId) {
          throw new TripReferenceNotFoundError('Employee', p.employeeId);
        }
      }

      const { trip, stops, passengers } = Trip.plan({
        tenantId,
        clientCompanyId: effectiveCompanyId,
        sourceRequestId: dto.sourceRequestId,
        plannedStartAt,
        plannedEndAt,
        stops: stopsInput,
        passengers: dto.passengers,
      });

      await this.repository.saveTrip(trip, client);
      await this.repository.saveStops(stops, client);
      await this.repository.savePassengers(passengers, client);

      let physicalCapacity = 0;

      if (dto.driverId) {
        const driver = await this.workforceRepository.findDriverById(dto.driverId, client);
        if (!driver || driver.tenantId !== tenantId) {
          throw new TripReferenceNotFoundError('Driver', dto.driverId);
        }
        const evalDriver = EligibilityService.evaluateDriver(driver, trip.plannedStartAt);
        const assignment = DriverAssignment.create({
          tenantId,
          tripId: trip.id,
          driverId: driver.id,
          eligibilitySnapshot: {
            isEligible: evalDriver.isEligible,
            reasons: evalDriver.reasons,
            licenseCategory: driver.licenseCategory,
          },
          assignedBy: toUuidOrNull(actorId) ?? undefined,
          reason: 'Initial trip planning assignment',
        });
        await this.repository.saveDriverAssignment(assignment, client);
        trip.setCurrentDriverAssignment(assignment.id);
      }

      if (dto.vehicleId) {
        const vehicle = await this.vehicleRepository.findById(dto.vehicleId, client);
        if (!vehicle || vehicle.tenantId !== tenantId) {
          throw new TripReferenceNotFoundError('Vehicle', dto.vehicleId);
        }
        physicalCapacity = vehicle.capacity;
        const assignment = VehicleAssignment.create({
          tenantId,
          tripId: trip.id,
          vehicleId: vehicle.id,
          capacitySnapshot: vehicle.capacity,
          assignedBy: toUuidOrNull(actorId) ?? undefined,
          reason: 'Initial trip planning assignment',
        });
        await this.repository.saveVehicleAssignment(assignment, client);
        trip.setCurrentVehicleAssignment(assignment.id);
      }

      if (dto.driverId || dto.vehicleId) {
        await this.repository.saveTrip(trip, client);
      }

      const capacityCalc = SegmentCapacityCalculator.calculate(stops, passengers, physicalCapacity);
      await this.repository.replaceSegmentCapacities(tenantId, trip.id, capacityCalc.segments, client);

      await this.outboxRepository.append(client, {
        eventId: randomUUID(),
        tenantId,
        aggregateType: 'Trip',
        aggregateId: trip.id,
        aggregateVersion: trip.version,
        schemaVersion: 1,
        occurredAt: new Date(),
        eventType: 'TripPlanned',
        payload: toIntegrationPayload({
          id: trip.id,
          clientCompanyId: trip.clientCompanyId,
          plannedStartAt: trip.plannedStartAt.toISOString(),
          plannedEndAt: trip.plannedEndAt.toISOString(),
          stopCount: stops.length,
          passengerCount: passengers.length,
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
          'TRIP_PLANNED',
          'Trip',
          trip.id,
          JSON.stringify({
            status: trip.status,
            stopCount: stops.length,
            passengerCount: passengers.length,
            currentDriverAssignmentId: trip.currentDriverAssignmentId,
            currentVehicleAssignmentId: trip.currentVehicleAssignmentId,
          }),
        ],
      );

      return this.toTripDto(trip, stops, passengers, capacityCalc.segments);
    });
  }

  async assignDriver(
    tenantId: string,
    tripId: string,
    dto: AssignResourceDto,
    actorId = 'system',
  ): Promise<DriverAssignmentResponseDto> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const trip = await this.repository.findTripById(tripId, undefined, client);
      if (!trip) {
        throw new TripNotFoundError(tripId);
      }

      const driver = await this.workforceRepository.findDriverById(dto.resourceId, client);
      if (!driver || driver.tenantId !== tenantId) {
        throw new TripReferenceNotFoundError('Driver', dto.resourceId);
      }

      const evalDriver = EligibilityService.evaluateDriver(driver, trip.plannedStartAt);
      const now = new Date();

      const previous = await this.repository.findActiveDriverAssignment(trip.id, client);
      if (previous) {
        previous.markReplaced(now);
        await this.repository.saveDriverAssignment(previous, client);
      }

      const assignment = DriverAssignment.create({
        tenantId,
        tripId: trip.id,
        driverId: driver.id,
        eligibilitySnapshot: {
          isEligible: evalDriver.isEligible,
          reasons: evalDriver.reasons,
          licenseCategory: driver.licenseCategory,
        },
        assignedBy: toUuidOrNull(actorId) ?? undefined,
        reason: dto.reason,
        now,
      });

      trip.setCurrentDriverAssignment(assignment.id, now);
      await this.repository.saveDriverAssignment(assignment, client);
      await this.repository.saveTrip(trip, client);

      await this.outboxRepository.append(client, {
        eventId: randomUUID(),
        tenantId,
        aggregateType: 'Trip',
        aggregateId: trip.id,
        aggregateVersion: trip.version,
        schemaVersion: 1,
        occurredAt: now,
        eventType: 'TripDriverAssigned',
        payload: toIntegrationPayload({
          tripId: trip.id,
          assignmentId: assignment.id,
          driverId: driver.id,
          replacedAssignmentId: previous?.id,
          reason: assignment.reason,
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
          'TRIP_DRIVER_ASSIGNED',
          'Trip',
          trip.id,
          JSON.stringify({
            driverId: driver.id,
            assignmentId: assignment.id,
            replacedAssignmentId: previous?.id,
            reason: assignment.reason,
          }),
        ],
      );

      return this.toDriverAssignmentDto(assignment);
    });
  }

  async assignVehicle(
    tenantId: string,
    tripId: string,
    dto: AssignResourceDto,
    actorId = 'system',
  ): Promise<VehicleAssignmentResponseDto> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const trip = await this.repository.findTripById(tripId, undefined, client);
      if (!trip) {
        throw new TripNotFoundError(tripId);
      }

      const vehicle = await this.vehicleRepository.findById(dto.resourceId, client);
      if (!vehicle || vehicle.tenantId !== tenantId) {
        throw new TripReferenceNotFoundError('Vehicle', dto.resourceId);
      }

      const now = new Date();
      const previous = await this.repository.findActiveVehicleAssignment(trip.id, client);
      if (previous) {
        previous.markReplaced(now);
        await this.repository.saveVehicleAssignment(previous, client);
      }

      const assignment = VehicleAssignment.create({
        tenantId,
        tripId: trip.id,
        vehicleId: vehicle.id,
        capacitySnapshot: vehicle.capacity,
        assignedBy: toUuidOrNull(actorId) ?? undefined,
        reason: dto.reason,
        now,
      });

      trip.setCurrentVehicleAssignment(assignment.id, now);
      await this.repository.saveVehicleAssignment(assignment, client);
      await this.repository.saveTrip(trip, client);

      // Atualiza projeção de capacidade por segmento com a capacidade do novo veículo
      const [stops, passengers] = await Promise.all([
        this.repository.listStops(trip.id, client),
        this.repository.listPassengers(trip.id, client),
      ]);
      const capacityCalc = SegmentCapacityCalculator.calculate(stops, passengers, vehicle.capacity);
      await this.repository.replaceSegmentCapacities(tenantId, trip.id, capacityCalc.segments, client);

      await this.outboxRepository.append(client, {
        eventId: randomUUID(),
        tenantId,
        aggregateType: 'Trip',
        aggregateId: trip.id,
        aggregateVersion: trip.version,
        schemaVersion: 1,
        occurredAt: now,
        eventType: 'TripVehicleAssigned',
        payload: toIntegrationPayload({
          tripId: trip.id,
          assignmentId: assignment.id,
          vehicleId: vehicle.id,
          capacitySnapshot: vehicle.capacity,
          replacedAssignmentId: previous?.id,
          reason: assignment.reason,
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
          'TRIP_VEHICLE_ASSIGNED',
          'Trip',
          trip.id,
          JSON.stringify({
            vehicleId: vehicle.id,
            assignmentId: assignment.id,
            capacitySnapshot: vehicle.capacity,
            replacedAssignmentId: previous?.id,
            reason: assignment.reason,
          }),
        ],
      );

      return this.toVehicleAssignmentDto(assignment);
    });
  }

  /**
   * Executa todos os ConfirmTrip guards mandatórios antes de confirmar a viagem.
   */
  async confirmTrip(
    tenantId: string,
    tripId: string,
    actorId = 'system',
  ): Promise<TripResponseDto> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const trip = await this.repository.findTripById(tripId, undefined, client);
      if (!trip) {
        throw new TripNotFoundError(tripId);
      }

      const [stops, passengers, activeDriverAssignment, activeVehicleAssignment] =
        await Promise.all([
          this.repository.listStops(trip.id, client),
          this.repository.listPassengers(trip.id, client),
          this.repository.findActiveDriverAssignment(trip.id, client),
          this.repository.findActiveVehicleAssignment(trip.id, client),
        ]);

      // Guard 1: motorista e veículo precisam estar alocados
      if (!activeDriverAssignment || !activeVehicleAssignment) {
        const missing: string[] = [];
        if (!activeDriverAssignment) missing.push('MISSING_DRIVER_ASSIGNMENT');
        if (!activeVehicleAssignment) missing.push('MISSING_VEHICLE_ASSIGNMENT');
        throw new TripConfirmationGuardError('MISSING_RESOURCE_ASSIGNMENT', missing);
      }

      const [driver, vehicle] = await Promise.all([
        this.workforceRepository.findDriverById(activeDriverAssignment.driverId, client),
        this.vehicleRepository.findById(activeVehicleAssignment.vehicleId, client),
      ]);

      if (!driver || !vehicle) {
        throw new TripConfirmationGuardError('RESOURCE_NOT_FOUND', [
          !driver ? 'DRIVER_NOT_FOUND' : 'VEHICLE_NOT_FOUND',
        ]);
      }

      // Guard 2: elegibilidade de motorista, veículo e compatibilidade CNH (M2 Gate)
      const eligibility = EligibilityService.evaluatePair(driver, vehicle, trip.plannedStartAt);
      if (!eligibility.isEligible) {
        throw new TripConfirmationGuardError('RESOURCE_INELIGIBLE', eligibility.reasons);
      }

      // Guard 3: capacidade física por segmento (incluindo seat_units)
      const capacityResult = SegmentCapacityCalculator.assertWithinCapacity(
        stops,
        passengers,
        vehicle.capacity,
      );

      // Guard 4: ausência de conflito temporal de motorista em outras viagens ativas
      const driverConflicts = await this.repository.findOverlappingConfirmedTripsForDriver(
        driver.id,
        trip.id,
        trip.plannedStartAt,
        trip.plannedEndAt,
        client,
      );
      if (driverConflicts.length > 0) {
        throw new TripConfirmationGuardError(
          'DRIVER_TIME_CONFLICT',
          driverConflicts.map((id) => `Driver already assigned to overlapping active trip ${id}`),
        );
      }

      // Guard 5: ausência de conflito temporal de veículo em outras viagens ativas
      const vehicleConflicts = await this.repository.findOverlappingConfirmedTripsForVehicle(
        vehicle.id,
        trip.id,
        trip.plannedStartAt,
        trip.plannedEndAt,
        client,
      );
      if (vehicleConflicts.length > 0) {
        throw new TripConfirmationGuardError(
          'VEHICLE_TIME_CONFLICT',
          vehicleConflicts.map((id) => `Vehicle already assigned to overlapping active trip ${id}`),
        );
      }

      // Todos os guards satisfeitos -> confirmar viagem e atualizar projeção
      const now = new Date();
      trip.confirm(now);
      await this.repository.saveTrip(trip, client);
      await this.repository.replaceSegmentCapacities(
        tenantId,
        trip.id,
        capacityResult.segments,
        client,
      );

      await this.outboxRepository.append(client, {
        eventId: randomUUID(),
        tenantId,
        aggregateType: 'Trip',
        aggregateId: trip.id,
        aggregateVersion: trip.version,
        schemaVersion: 1,
        occurredAt: now,
        eventType: 'TripConfirmed',
        payload: toIntegrationPayload({
          tripId: trip.id,
          driverId: driver.id,
          vehicleId: vehicle.id,
          maxPlannedOccupancy: capacityResult.maxPlannedOccupancy,
          vehicleCapacity: vehicle.capacity,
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
          'TRIP_CONFIRMED',
          'Trip',
          trip.id,
          JSON.stringify({
            status: trip.status,
            driverId: driver.id,
            vehicleId: vehicle.id,
            maxPlannedOccupancy: capacityResult.maxPlannedOccupancy,
          }),
        ],
      );

      return this.toTripDto(trip, stops, passengers, capacityResult.segments);
    });
  }

  async dispatchTrip(
    tenantId: string,
    tripId: string,
    actorId = 'system',
  ): Promise<TripResponseDto> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const trip = await this.repository.findTripById(tripId, undefined, client);
      if (!trip) {
        throw new TripNotFoundError(tripId);
      }

      const now = new Date();
      trip.dispatch(now);
      await this.repository.saveTrip(trip, client);

      await this.outboxRepository.append(client, {
        eventId: randomUUID(),
        tenantId,
        aggregateType: 'Trip',
        aggregateId: trip.id,
        aggregateVersion: trip.version,
        schemaVersion: 1,
        occurredAt: now,
        eventType: 'TripDispatched',
        payload: toIntegrationPayload({
          tripId: trip.id,
          actualStartAt: trip.actualStartAt?.toISOString(),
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
          'TRIP_DISPATCHED',
          'Trip',
          trip.id,
          JSON.stringify({ status: trip.status, actualStartAt: trip.actualStartAt }),
        ],
      );

      return this.toTripDto(trip);
    });
  }

  async arriveAtStop(
    tenantId: string,
    tripId: string,
    stopId: string,
    actorId = 'system',
  ): Promise<TripStopResponseDto> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const trip = await this.repository.findTripById(tripId, undefined, client);
      if (!trip) {
        throw new TripNotFoundError(tripId);
      }
      const stop = await this.repository.findStopById(tripId, stopId, client);
      if (!stop) {
        throw new TripStopNotFoundError(tripId, stopId);
      }

      const now = new Date();
      stop.arrive(now);
      await this.repository.saveStop(stop, client);

      await this.outboxRepository.append(client, {
        eventId: randomUUID(),
        tenantId,
        aggregateType: 'Trip',
        aggregateId: trip.id,
        aggregateVersion: trip.version,
        schemaVersion: 1,
        occurredAt: now,
        eventType: 'TripStopArrived',
        payload: toIntegrationPayload({
          tripId: trip.id,
          stopId: stop.id,
          sequenceNo: stop.sequenceNo,
          actualArrivalAt: stop.actualArrivalAt?.toISOString(),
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
          'TRIP_STOP_ARRIVED',
          'TripStop',
          stop.id,
          JSON.stringify({ tripId: trip.id, status: stop.status }),
        ],
      );

      return this.toStopDto(stop);
    });
  }

  async completeStop(
    tenantId: string,
    tripId: string,
    stopId: string,
    actorId = 'system',
  ): Promise<TripStopResponseDto> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const trip = await this.repository.findTripById(tripId, undefined, client);
      if (!trip) {
        throw new TripNotFoundError(tripId);
      }
      const stop = await this.repository.findStopById(tripId, stopId, client);
      if (!stop) {
        throw new TripStopNotFoundError(tripId, stopId);
      }

      const now = new Date();
      stop.complete(now);
      await this.repository.saveStop(stop, client);

      await this.outboxRepository.append(client, {
        eventId: randomUUID(),
        tenantId,
        aggregateType: 'Trip',
        aggregateId: trip.id,
        aggregateVersion: trip.version,
        schemaVersion: 1,
        occurredAt: now,
        eventType: 'TripStopCompleted',
        payload: toIntegrationPayload({
          tripId: trip.id,
          stopId: stop.id,
          sequenceNo: stop.sequenceNo,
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
          'TRIP_STOP_COMPLETED',
          'TripStop',
          stop.id,
          JSON.stringify({ tripId: trip.id, status: stop.status }),
        ],
      );

      return this.toStopDto(stop);
    });
  }

  async completeTrip(
    tenantId: string,
    tripId: string,
    actorId = 'system',
  ): Promise<TripResponseDto> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const trip = await this.repository.findTripById(tripId, undefined, client);
      if (!trip) {
        throw new TripNotFoundError(tripId);
      }

      const now = new Date();
      trip.complete(now);
      await this.repository.saveTrip(trip, client);

      await this.outboxRepository.append(client, {
        eventId: randomUUID(),
        tenantId,
        aggregateType: 'Trip',
        aggregateId: trip.id,
        aggregateVersion: trip.version,
        schemaVersion: 1,
        occurredAt: now,
        eventType: 'TripCompleted',
        payload: toIntegrationPayload({
          tripId: trip.id,
          actualEndAt: trip.actualEndAt?.toISOString(),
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
          'TRIP_COMPLETED',
          'Trip',
          trip.id,
          JSON.stringify({ status: trip.status, actualEndAt: trip.actualEndAt }),
        ],
      );

      return this.toTripDto(trip);
    });
  }

  async cancelTrip(
    tenantId: string,
    tripId: string,
    reason?: string,
    actorId = 'system',
  ): Promise<TripResponseDto> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const trip = await this.repository.findTripById(tripId, undefined, client);
      if (!trip) {
        throw new TripNotFoundError(tripId);
      }

      const now = new Date();
      trip.cancel(reason, now);
      await this.repository.saveTrip(trip, client);

      await this.outboxRepository.append(client, {
        eventId: randomUUID(),
        tenantId,
        aggregateType: 'Trip',
        aggregateId: trip.id,
        aggregateVersion: trip.version,
        schemaVersion: 1,
        occurredAt: now,
        eventType: 'TripCancelled',
        payload: toIntegrationPayload({
          tripId: trip.id,
          reason: trip.cancellationReason,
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
          'TRIP_CANCELLED',
          'Trip',
          trip.id,
          JSON.stringify({ status: trip.status, reason: trip.cancellationReason }),
        ],
      );

      return this.toTripDto(trip);
    });
  }

  async terminateTrip(
    tenantId: string,
    tripId: string,
    reason: string,
    actorId = 'system',
  ): Promise<TripResponseDto> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const trip = await this.repository.findTripById(tripId, undefined, client);
      if (!trip) {
        throw new TripNotFoundError(tripId);
      }

      const now = new Date();
      trip.terminate(reason, now);
      await this.repository.saveTrip(trip, client);

      await this.outboxRepository.append(client, {
        eventId: randomUUID(),
        tenantId,
        aggregateType: 'Trip',
        aggregateId: trip.id,
        aggregateVersion: trip.version,
        schemaVersion: 1,
        occurredAt: now,
        eventType: 'TripTerminated',
        payload: toIntegrationPayload({
          tripId: trip.id,
          reason: trip.terminationReason,
          actualEndAt: trip.actualEndAt?.toISOString(),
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
          'TRIP_TERMINATED',
          'Trip',
          trip.id,
          JSON.stringify({ status: trip.status, reason: trip.terminationReason }),
        ],
      );

      return this.toTripDto(trip);
    });
  }

  async findById(
    tenantId: string,
    tripId: string,
    scopedClientCompanyId?: string,
  ): Promise<TripResponseDto> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const trip = await this.repository.findTripById(tripId, scopedClientCompanyId, client);
      if (!trip) {
        throw new TripNotFoundError(tripId);
      }
      const [stops, passengers, segments] = await Promise.all([
        this.repository.listStops(trip.id, client),
        this.repository.listPassengers(trip.id, client),
        this.repository.listSegmentCapacities(trip.id, client),
      ]);
      return this.toTripDto(trip, stops, passengers, segments);
    });
  }

  async list(
    tenantId: string,
    filter?: ListTripsFilter,
    scopedClientCompanyId?: string,
  ): Promise<{ items: TripResponseDto[]; total: number }> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const effectiveFilter: ListTripsFilter = {
        ...filter,
        clientCompanyId: scopedClientCompanyId ?? filter?.clientCompanyId,
      };
      const result = await this.repository.listTrips(effectiveFilter, client);
      return {
        items: result.items.map((t) => this.toTripDto(t)),
        total: result.total,
      };
    });
  }

  async listStops(
    tenantId: string,
    tripId: string,
    scopedClientCompanyId?: string,
  ): Promise<TripStopResponseDto[]> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const trip = await this.repository.findTripById(tripId, scopedClientCompanyId, client);
      if (!trip) {
        throw new TripNotFoundError(tripId);
      }
      const stops = await this.repository.listStops(trip.id, client);
      return stops.map((s) => this.toStopDto(s));
    });
  }

  async getSegmentCapacities(
    tenantId: string,
    tripId: string,
    scopedClientCompanyId?: string,
  ): Promise<SegmentCapacityProjection[]> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const trip = await this.repository.findTripById(tripId, scopedClientCompanyId, client);
      if (!trip) {
        throw new TripNotFoundError(tripId);
      }
      return this.repository.listSegmentCapacities(trip.id, client);
    });
  }

  async listAssignmentHistory(
    tenantId: string,
    tripId: string,
  ): Promise<{
    drivers: DriverAssignmentResponseDto[];
    vehicles: VehicleAssignmentResponseDto[];
  }> {
    return this.withTenantTransaction(tenantId, async (client) => {
      const trip = await this.repository.findTripById(tripId, undefined, client);
      if (!trip) {
        throw new TripNotFoundError(tripId);
      }
      const [drivers, vehicles] = await Promise.all([
        this.repository.listDriverAssignments(trip.id, client),
        this.repository.listVehicleAssignments(trip.id, client),
      ]);
      return {
        drivers: drivers.map((d) => this.toDriverAssignmentDto(d)),
        vehicles: vehicles.map((v) => this.toVehicleAssignmentDto(v)),
      };
    });
  }

  private toTripDto(
    trip: Trip,
    stops?: TripStop[],
    passengers?: TripPassenger[],
    segments?: SegmentCapacityProjection[],
  ): TripResponseDto {
    return {
      id: trip.id,
      tenantId: trip.tenantId,
      clientCompanyId: trip.clientCompanyId,
      sourceRequestId: trip.sourceRequestId,
      status: trip.status,
      plannedStartAt: trip.plannedStartAt.toISOString(),
      plannedEndAt: trip.plannedEndAt.toISOString(),
      actualStartAt: trip.actualStartAt?.toISOString(),
      actualEndAt: trip.actualEndAt?.toISOString(),
      terminationReason: trip.terminationReason,
      cancellationReason: trip.cancellationReason,
      currentVehicleAssignmentId: trip.currentVehicleAssignmentId,
      currentDriverAssignmentId: trip.currentDriverAssignmentId,
      version: trip.version,
      createdAt: trip.createdAt.toISOString(),
      updatedAt: trip.updatedAt.toISOString(),
      stops: stops?.map((s) => this.toStopDto(s)),
      passengers: passengers?.map((p) => ({
        id: p.id,
        employeeId: p.employeeId,
        pickupStopId: p.pickupStopId,
        dropoffStopId: p.dropoffStopId,
        status: p.status,
        seatUnits: p.seatUnits,
      })),
      segments,
    };
  }

  private toStopDto(stop: TripStop): TripStopResponseDto {
    return {
      id: stop.id,
      sequenceNo: stop.sequenceNo,
      stopType: stop.stopType,
      locationSnapshot: stop.locationSnapshot,
      point: stop.point,
      plannedArrivalAt: stop.plannedArrivalAt?.toISOString(),
      actualArrivalAt: stop.actualArrivalAt?.toISOString(),
      status: stop.status,
      version: stop.version,
    };
  }

  private toDriverAssignmentDto(a: DriverAssignment): DriverAssignmentResponseDto {
    return {
      id: a.id,
      driverId: a.driverId,
      effectiveFrom: a.effectiveFrom.toISOString(),
      effectiveTo: a.effectiveTo?.toISOString(),
      status: a.status,
      eligibilitySnapshot: a.eligibilitySnapshot,
      reason: a.reason,
    };
  }

  private toVehicleAssignmentDto(a: VehicleAssignment): VehicleAssignmentResponseDto {
    return {
      id: a.id,
      vehicleId: a.vehicleId,
      effectiveFrom: a.effectiveFrom.toISOString(),
      effectiveTo: a.effectiveTo?.toISOString(),
      status: a.status,
      capacitySnapshot: a.capacitySnapshot,
      reason: a.reason,
    };
  }
}
