import { Inject, Injectable } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { POSTGRES_POOL } from '../../../common/database/database.module';
import { Trip, type TripProps } from '../domain/trip.entity';
import { TripStop, type TripStopProps } from '../domain/trip-stop.entity';
import { TripPassenger, type TripPassengerProps } from '../domain/trip-passenger.entity';
import {
  DriverAssignment,
  VehicleAssignment,
  type DriverAssignmentProps,
  type VehicleAssignmentProps,
} from '../domain/trip-assignments.entity';
import type { ITripRepository, ListTripsFilter } from '../domain/trip.repository';
import {
  type AssignmentStatus,
  type SegmentCapacityProjection,
  type TripPassengerStatus,
  type TripStatus,
  type TripStopStatus,
  type TripStopType,
  TripDomainError,
} from '../domain/trip.types';

interface TripRow {
  id: string;
  tenant_id: string;
  client_company_id: string | null;
  source_request_id: string | null;
  status: TripStatus;
  planned_start_at: Date;
  planned_end_at: Date;
  actual_start_at: Date | null;
  actual_end_at: Date | null;
  termination_reason: string | null;
  cancellation_reason: string | null;
  current_vehicle_assignment_id: string | null;
  current_driver_assignment_id: string | null;
  version: string | number;
  created_at: Date;
  updated_at: Date;
}

interface TripStopRow {
  id: string;
  tenant_id: string;
  trip_id: string;
  sequence_no: number;
  stop_type: TripStopType;
  location_snapshot: Record<string, unknown> | string;
  longitude: string | number;
  latitude: string | number;
  planned_arrival_at: Date | null;
  actual_arrival_at: Date | null;
  status: TripStopStatus;
  version: string | number;
  created_at: Date;
  updated_at: Date;
}

interface TripPassengerRow {
  id: string;
  tenant_id: string;
  trip_id: string;
  employee_id: string;
  pickup_stop_id: string;
  dropoff_stop_id: string;
  status: TripPassengerStatus;
  seat_units: number;
  version: string | number;
  created_at: Date;
  updated_at: Date;
}

interface DriverAssignmentRow {
  id: string;
  tenant_id: string;
  trip_id: string;
  driver_id: string;
  effective_from: Date;
  effective_to: Date | null;
  status: AssignmentStatus;
  eligibility_snapshot: Record<string, unknown> | string;
  assigned_by: string | null;
  reason: string | null;
  created_at: Date;
}

interface VehicleAssignmentRow {
  id: string;
  tenant_id: string;
  trip_id: string;
  vehicle_id: string;
  effective_from: Date;
  effective_to: Date | null;
  status: AssignmentStatus;
  capacity_snapshot: number;
  assigned_by: string | null;
  reason: string | null;
  created_at: Date;
}

interface SegmentCapacityRow {
  from_stop_id: string;
  to_stop_id: string;
  from_sequence_no: number;
  to_sequence_no: number;
  segment_index: number;
  physical_capacity: number;
  planned_occupancy: number;
  confirmed_occupancy: number;
}

@Injectable()
export class PostgresTripRepository implements ITripRepository {
  constructor(
    @Inject(POSTGRES_POOL)
    private readonly pool: Pool,
  ) {}

  private getRunner(client?: PoolClient): Pool | PoolClient {
    return client ?? this.pool;
  }

  async saveTrip(trip: Trip, client?: PoolClient): Promise<void> {
    const runner = this.getRunner(client);

    const existing = await runner.query<{ version: string | number }>(
      `SELECT version FROM transport.trips WHERE id = $1`,
      [trip.id],
    );

    if (existing.rows.length === 0) {
      await runner.query(
        `INSERT INTO transport.trips (
           id, tenant_id, client_company_id, source_request_id, status,
           planned_start_at, planned_end_at, actual_start_at, actual_end_at,
           termination_reason, cancellation_reason,
           current_vehicle_assignment_id, current_driver_assignment_id,
           version, created_at, updated_at
         ) VALUES (
           $1, $2, $3, $4, $5,
           $6, $7, $8, $9,
           $10, $11,
           $12, $13,
           $14, $15, $16
         )`,
        [
          trip.id,
          trip.tenantId,
          trip.clientCompanyId ?? null,
          trip.sourceRequestId ?? null,
          trip.status,
          trip.plannedStartAt,
          trip.plannedEndAt,
          trip.actualStartAt ?? null,
          trip.actualEndAt ?? null,
          trip.terminationReason ?? null,
          trip.cancellationReason ?? null,
          trip.currentVehicleAssignmentId ?? null,
          trip.currentDriverAssignmentId ?? null,
          trip.version,
          trip.createdAt,
          trip.updatedAt,
        ],
      );
    } else {
      const updateRes = await runner.query(
        `UPDATE transport.trips SET
           status = $1,
           actual_start_at = $2,
           actual_end_at = $3,
           termination_reason = $4,
           cancellation_reason = $5,
           current_vehicle_assignment_id = $6,
           current_driver_assignment_id = $7,
           version = version + 1,
           updated_at = $8
         WHERE id = $9 AND tenant_id = $10 AND version = $11
         RETURNING version`,
        [
          trip.status,
          trip.actualStartAt ?? null,
          trip.actualEndAt ?? null,
          trip.terminationReason ?? null,
          trip.cancellationReason ?? null,
          trip.currentVehicleAssignmentId ?? null,
          trip.currentDriverAssignmentId ?? null,
          trip.updatedAt,
          trip.id,
          trip.tenantId,
          trip.version,
        ],
      );

      if (updateRes.rowCount === 0) {
        throw new TripDomainError(
          `Trip optimistic lock conflict for id ${trip.id} (version ${trip.version})`,
        );
      }
    }
  }

  async findTripById(
    id: string,
    scopedClientCompanyId?: string,
    client?: PoolClient,
  ): Promise<Trip | null> {
    const runner = this.getRunner(client);
    const values: unknown[] = [id];
    let companyFilter = '';

    if (scopedClientCompanyId) {
      companyFilter = 'AND client_company_id = $2';
      values.push(scopedClientCompanyId);
    }

    const res = await runner.query<TripRow>(
      `SELECT id, tenant_id, client_company_id, source_request_id, status,
              planned_start_at, planned_end_at, actual_start_at, actual_end_at,
              termination_reason, cancellation_reason,
              current_vehicle_assignment_id, current_driver_assignment_id,
              version, created_at, updated_at
       FROM transport.trips
       WHERE id = $1 ${companyFilter}`,
      values,
    );

    if (res.rows.length === 0) {
      return null;
    }

    return this.mapToTrip(res.rows[0]);
  }

  async listTrips(
    filter?: ListTripsFilter,
    client?: PoolClient,
  ): Promise<{ items: Trip[]; total: number }> {
    const runner = this.getRunner(client);
    const conditions: string[] = [];
    const values: unknown[] = [];
    let idx = 1;

    if (filter?.clientCompanyId) {
      conditions.push(`client_company_id = $${idx++}`);
      values.push(filter.clientCompanyId);
    }
    if (filter?.status) {
      conditions.push(`status = $${idx++}`);
      values.push(filter.status);
    }
    if (filter?.fromDate) {
      conditions.push(`planned_end_at >= $${idx++}`);
      values.push(filter.fromDate);
    }
    if (filter?.toDate) {
      conditions.push(`planned_start_at <= $${idx++}`);
      values.push(filter.toDate);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const countRes = await runner.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM transport.trips ${whereClause}`,
      values,
    );
    const total = Number.parseInt(countRes.rows[0]?.count ?? '0', 10);

    const limit = filter?.limit ?? 50;
    const offset = filter?.offset ?? 0;

    const query = `
      SELECT id, tenant_id, client_company_id, source_request_id, status,
             planned_start_at, planned_end_at, actual_start_at, actual_end_at,
             termination_reason, cancellation_reason,
             current_vehicle_assignment_id, current_driver_assignment_id,
             version, created_at, updated_at
      FROM transport.trips
      ${whereClause}
      ORDER BY planned_start_at ASC
      LIMIT $${idx++} OFFSET $${idx++}
    `;

    values.push(limit, offset);
    const rowsRes = await runner.query<TripRow>(query, values);

    return {
      items: rowsRes.rows.map((r) => this.mapToTrip(r)),
      total,
    };
  }

  async saveStops(stops: TripStop[], client?: PoolClient): Promise<void> {
    for (const stop of stops) {
      await this.saveStop(stop, client);
    }
  }

  async saveStop(stop: TripStop, client?: PoolClient): Promise<void> {
    const runner = this.getRunner(client);
    const existing = await runner.query<{ version: string | number }>(
      `SELECT version FROM transport.trip_stops WHERE id = $1`,
      [stop.id],
    );

    if (existing.rows.length === 0) {
      await runner.query(
        `INSERT INTO transport.trip_stops (
           id, tenant_id, trip_id, sequence_no, stop_type,
           location_snapshot, point, planned_arrival_at, actual_arrival_at,
           status, version, created_at, updated_at
         ) VALUES (
           $1, $2, $3, $4, $5,
           $6::jsonb,
           ST_SetSRID(ST_MakePoint($7, $8), 4326)::geography,
           $9, $10, $11, $12, $13, $14
         )`,
        [
          stop.id,
          stop.tenantId,
          stop.tripId,
          stop.sequenceNo,
          stop.stopType,
          JSON.stringify(stop.locationSnapshot),
          stop.point.longitude,
          stop.point.latitude,
          stop.plannedArrivalAt ?? null,
          stop.actualArrivalAt ?? null,
          stop.status,
          stop.version,
          stop.createdAt,
          stop.updatedAt,
        ],
      );
    } else {
      const updateRes = await runner.query(
        `UPDATE transport.trip_stops SET
           actual_arrival_at = $1,
           status = $2,
           version = version + 1,
           updated_at = $3
         WHERE id = $4 AND tenant_id = $5 AND version = $6
         RETURNING version`,
        [
          stop.actualArrivalAt ?? null,
          stop.status,
          stop.updatedAt,
          stop.id,
          stop.tenantId,
          stop.version,
        ],
      );

      if (updateRes.rowCount === 0) {
        throw new TripDomainError(
          `TripStop optimistic lock conflict for id ${stop.id} (version ${stop.version})`,
        );
      }
    }
  }

  async findStopById(
    tripId: string,
    stopId: string,
    client?: PoolClient,
  ): Promise<TripStop | null> {
    const runner = this.getRunner(client);
    const res = await runner.query<TripStopRow>(
      `SELECT id, tenant_id, trip_id, sequence_no, stop_type,
              location_snapshot,
              ST_X(point::geometry) AS longitude,
              ST_Y(point::geometry) AS latitude,
              planned_arrival_at, actual_arrival_at,
              status, version, created_at, updated_at
       FROM transport.trip_stops
       WHERE trip_id = $1 AND id = $2`,
      [tripId, stopId],
    );

    if (res.rows.length === 0) {
      return null;
    }
    return this.mapToStop(res.rows[0]);
  }

  async listStops(tripId: string, client?: PoolClient): Promise<TripStop[]> {
    const runner = this.getRunner(client);
    const res = await runner.query<TripStopRow>(
      `SELECT id, tenant_id, trip_id, sequence_no, stop_type,
              location_snapshot,
              ST_X(point::geometry) AS longitude,
              ST_Y(point::geometry) AS latitude,
              planned_arrival_at, actual_arrival_at,
              status, version, created_at, updated_at
       FROM transport.trip_stops
       WHERE trip_id = $1
       ORDER BY sequence_no ASC`,
      [tripId],
    );

    return res.rows.map((r) => this.mapToStop(r));
  }

  async savePassengers(passengers: TripPassenger[], client?: PoolClient): Promise<void> {
    const runner = this.getRunner(client);
    for (const p of passengers) {
      await runner.query(
        `INSERT INTO transport.trip_passengers (
           id, tenant_id, trip_id, employee_id, pickup_stop_id, dropoff_stop_id,
           status, seat_units, version, created_at, updated_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [
          p.id,
          p.tenantId,
          p.tripId,
          p.employeeId,
          p.pickupStopId,
          p.dropoffStopId,
          p.status,
          p.seatUnits,
          p.version,
          p.createdAt,
          p.updatedAt,
        ],
      );
    }
  }

  async listPassengers(tripId: string, client?: PoolClient): Promise<TripPassenger[]> {
    const runner = this.getRunner(client);
    const res = await runner.query<TripPassengerRow>(
      `SELECT id, tenant_id, trip_id, employee_id, pickup_stop_id, dropoff_stop_id,
              status, seat_units, version, created_at, updated_at
       FROM transport.trip_passengers
       WHERE trip_id = $1
       ORDER BY created_at ASC`,
      [tripId],
    );

    return res.rows.map((r) => this.mapToPassenger(r));
  }

  async saveDriverAssignment(assignment: DriverAssignment, client?: PoolClient): Promise<void> {
    const runner = this.getRunner(client);
    const existing = await runner.query<{ id: string }>(
      `SELECT id FROM transport.driver_assignments WHERE id = $1`,
      [assignment.id],
    );

    if (existing.rows.length === 0) {
      await runner.query(
        `INSERT INTO transport.driver_assignments (
           id, tenant_id, trip_id, driver_id, effective_from, effective_to,
           status, eligibility_snapshot, assigned_by, reason, created_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10, $11)`,
        [
          assignment.id,
          assignment.tenantId,
          assignment.tripId,
          assignment.driverId,
          assignment.effectiveFrom,
          assignment.effectiveTo ?? null,
          assignment.status,
          JSON.stringify(assignment.eligibilitySnapshot),
          assignment.assignedBy ?? null,
          assignment.reason ?? null,
          assignment.createdAt,
        ],
      );
    } else {
      await runner.query(
        `UPDATE transport.driver_assignments SET
           effective_to = $1,
           status = $2
         WHERE id = $3 AND tenant_id = $4`,
        [
          assignment.effectiveTo ?? null,
          assignment.status,
          assignment.id,
          assignment.tenantId,
        ],
      );
    }
  }

  async findActiveDriverAssignment(
    tripId: string,
    client?: PoolClient,
  ): Promise<DriverAssignment | null> {
    const runner = this.getRunner(client);
    const res = await runner.query<DriverAssignmentRow>(
      `SELECT id, tenant_id, trip_id, driver_id, effective_from, effective_to,
              status, eligibility_snapshot, assigned_by, reason, created_at
       FROM transport.driver_assignments
       WHERE trip_id = $1 AND status = 'ACTIVE'
       ORDER BY effective_from DESC
       LIMIT 1`,
      [tripId],
    );

    if (res.rows.length === 0) {
      return null;
    }
    return this.mapToDriverAssignment(res.rows[0]);
  }

  async listDriverAssignments(
    tripId: string,
    client?: PoolClient,
  ): Promise<DriverAssignment[]> {
    const runner = this.getRunner(client);
    const res = await runner.query<DriverAssignmentRow>(
      `SELECT id, tenant_id, trip_id, driver_id, effective_from, effective_to,
              status, eligibility_snapshot, assigned_by, reason, created_at
       FROM transport.driver_assignments
       WHERE trip_id = $1
       ORDER BY effective_from ASC`,
      [tripId],
    );

    return res.rows.map((r) => this.mapToDriverAssignment(r));
  }

  async findOverlappingConfirmedTripsForDriver(
    driverId: string,
    excludeTripId: string,
    windowStart: Date,
    windowEnd: Date,
    client?: PoolClient,
  ): Promise<string[]> {
    const runner = this.getRunner(client);
    const res = await runner.query<{ id: string }>(
      `SELECT t.id
       FROM transport.trips t
       INNER JOIN transport.driver_assignments da
         ON da.tenant_id = t.tenant_id AND da.trip_id = t.id AND da.status = 'ACTIVE'
       WHERE da.driver_id = $1
         AND t.id <> $2
         AND t.status IN ('CONFIRMED', 'IN_PROGRESS')
         AND t.planned_start_at < $4
         AND t.planned_end_at > $3`,
      [driverId, excludeTripId, windowStart, windowEnd],
    );

    return res.rows.map((r) => r.id);
  }

  async saveVehicleAssignment(assignment: VehicleAssignment, client?: PoolClient): Promise<void> {
    const runner = this.getRunner(client);
    const existing = await runner.query<{ id: string }>(
      `SELECT id FROM transport.vehicle_assignments WHERE id = $1`,
      [assignment.id],
    );

    if (existing.rows.length === 0) {
      await runner.query(
        `INSERT INTO transport.vehicle_assignments (
           id, tenant_id, trip_id, vehicle_id, effective_from, effective_to,
           status, capacity_snapshot, assigned_by, reason, created_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [
          assignment.id,
          assignment.tenantId,
          assignment.tripId,
          assignment.vehicleId,
          assignment.effectiveFrom,
          assignment.effectiveTo ?? null,
          assignment.status,
          assignment.capacitySnapshot,
          assignment.assignedBy ?? null,
          assignment.reason ?? null,
          assignment.createdAt,
        ],
      );
    } else {
      await runner.query(
        `UPDATE transport.vehicle_assignments SET
           effective_to = $1,
           status = $2
         WHERE id = $3 AND tenant_id = $4`,
        [
          assignment.effectiveTo ?? null,
          assignment.status,
          assignment.id,
          assignment.tenantId,
        ],
      );
    }
  }

  async findActiveVehicleAssignment(
    tripId: string,
    client?: PoolClient,
  ): Promise<VehicleAssignment | null> {
    const runner = this.getRunner(client);
    const res = await runner.query<VehicleAssignmentRow>(
      `SELECT id, tenant_id, trip_id, vehicle_id, effective_from, effective_to,
              status, capacity_snapshot, assigned_by, reason, created_at
       FROM transport.vehicle_assignments
       WHERE trip_id = $1 AND status = 'ACTIVE'
       ORDER BY effective_from DESC
       LIMIT 1`,
      [tripId],
    );

    if (res.rows.length === 0) {
      return null;
    }
    return this.mapToVehicleAssignment(res.rows[0]);
  }

  async listVehicleAssignments(
    tripId: string,
    client?: PoolClient,
  ): Promise<VehicleAssignment[]> {
    const runner = this.getRunner(client);
    const res = await runner.query<VehicleAssignmentRow>(
      `SELECT id, tenant_id, trip_id, vehicle_id, effective_from, effective_to,
              status, capacity_snapshot, assigned_by, reason, created_at
       FROM transport.vehicle_assignments
       WHERE trip_id = $1
       ORDER BY effective_from ASC`,
      [tripId],
    );

    return res.rows.map((r) => this.mapToVehicleAssignment(r));
  }

  async findOverlappingConfirmedTripsForVehicle(
    vehicleId: string,
    excludeTripId: string,
    windowStart: Date,
    windowEnd: Date,
    client?: PoolClient,
  ): Promise<string[]> {
    const runner = this.getRunner(client);
    const res = await runner.query<{ id: string }>(
      `SELECT t.id
       FROM transport.trips t
       INNER JOIN transport.vehicle_assignments va
         ON va.tenant_id = t.tenant_id AND va.trip_id = t.id AND va.status = 'ACTIVE'
       WHERE va.vehicle_id = $1
         AND t.id <> $2
         AND t.status IN ('CONFIRMED', 'IN_PROGRESS')
         AND t.planned_start_at < $4
         AND t.planned_end_at > $3`,
      [vehicleId, excludeTripId, windowStart, windowEnd],
    );

    return res.rows.map((r) => r.id);
  }

  async replaceSegmentCapacities(
    tenantId: string,
    tripId: string,
    segments: SegmentCapacityProjection[],
    client?: PoolClient,
  ): Promise<void> {
    const runner = this.getRunner(client);
    await runner.query(
      `DELETE FROM transport.trip_segment_capacity WHERE trip_id = $1`,
      [tripId],
    );

    for (const seg of segments) {
      await runner.query(
        `INSERT INTO transport.trip_segment_capacity (
           tenant_id, trip_id, from_stop_id, to_stop_id, segment_index,
           physical_capacity, planned_occupancy, confirmed_occupancy,
           projection_version, updated_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 1, now())`,
        [
          tenantId,
          tripId,
          seg.fromStopId,
          seg.toStopId,
          seg.segmentIndex,
          seg.physicalCapacity,
          seg.plannedOccupancy,
          seg.confirmedOccupancy,
        ],
      );
    }
  }

  async listSegmentCapacities(
    tripId: string,
    client?: PoolClient,
  ): Promise<SegmentCapacityProjection[]> {
    const runner = this.getRunner(client);
    const res = await runner.query<SegmentCapacityRow>(
      `SELECT sc.from_stop_id, sc.to_stop_id,
              fs.sequence_no AS from_sequence_no,
              ts.sequence_no AS to_sequence_no,
              sc.segment_index, sc.physical_capacity,
              sc.planned_occupancy, sc.confirmed_occupancy
       FROM transport.trip_segment_capacity sc
       INNER JOIN transport.trip_stops fs ON fs.tenant_id = sc.tenant_id AND fs.id = sc.from_stop_id
       INNER JOIN transport.trip_stops ts ON ts.tenant_id = sc.tenant_id AND ts.id = sc.to_stop_id
       WHERE sc.trip_id = $1
       ORDER BY sc.segment_index ASC`,
      [tripId],
    );

    return res.rows.map((r) => ({
      fromStopId: r.from_stop_id,
      toStopId: r.to_stop_id,
      fromSequenceNo: Number(r.from_sequence_no),
      toSequenceNo: Number(r.to_sequence_no),
      segmentIndex: Number(r.segment_index),
      physicalCapacity: Number(r.physical_capacity),
      plannedOccupancy: Number(r.planned_occupancy),
      confirmedOccupancy: Number(r.confirmed_occupancy),
      remainingCapacity: Number(r.physical_capacity) - Number(r.planned_occupancy),
    }));
  }

  private mapToTrip(row: TripRow): Trip {
    const props: TripProps = {
      id: row.id,
      tenantId: row.tenant_id,
      clientCompanyId: row.client_company_id ?? undefined,
      sourceRequestId: row.source_request_id ?? undefined,
      status: row.status,
      plannedStartAt: new Date(row.planned_start_at),
      plannedEndAt: new Date(row.planned_end_at),
      actualStartAt: row.actual_start_at ? new Date(row.actual_start_at) : undefined,
      actualEndAt: row.actual_end_at ? new Date(row.actual_end_at) : undefined,
      terminationReason: row.termination_reason ?? undefined,
      cancellationReason: row.cancellation_reason ?? undefined,
      currentVehicleAssignmentId: row.current_vehicle_assignment_id ?? undefined,
      currentDriverAssignmentId: row.current_driver_assignment_id ?? undefined,
      version: Number(row.version),
      createdAt: new Date(row.created_at),
      updatedAt: new Date(row.updated_at),
    };
    return Trip.reconstitute(props);
  }

  private mapToStop(row: TripStopRow): TripStop {
    const snapshot =
      typeof row.location_snapshot === 'string'
        ? JSON.parse(row.location_snapshot)
        : (row.location_snapshot ?? {});

    const props: TripStopProps = {
      id: row.id,
      tenantId: row.tenant_id,
      tripId: row.trip_id,
      sequenceNo: Number(row.sequence_no),
      stopType: row.stop_type,
      locationSnapshot: snapshot,
      point: {
        latitude: Number(row.latitude),
        longitude: Number(row.longitude),
      },
      plannedArrivalAt: row.planned_arrival_at ? new Date(row.planned_arrival_at) : undefined,
      actualArrivalAt: row.actual_arrival_at ? new Date(row.actual_arrival_at) : undefined,
      status: row.status,
      version: Number(row.version),
      createdAt: new Date(row.created_at),
      updatedAt: new Date(row.updated_at),
    };
    return TripStop.reconstitute(props);
  }

  private mapToPassenger(row: TripPassengerRow): TripPassenger {
    const props: TripPassengerProps = {
      id: row.id,
      tenantId: row.tenant_id,
      tripId: row.trip_id,
      employeeId: row.employee_id,
      pickupStopId: row.pickup_stop_id,
      dropoffStopId: row.dropoff_stop_id,
      status: row.status,
      seatUnits: Number(row.seat_units),
      version: Number(row.version),
      createdAt: new Date(row.created_at),
      updatedAt: new Date(row.updated_at),
    };
    return TripPassenger.reconstitute(props);
  }

  private mapToDriverAssignment(row: DriverAssignmentRow): DriverAssignment {
    const snapshot =
      typeof row.eligibility_snapshot === 'string'
        ? JSON.parse(row.eligibility_snapshot)
        : (row.eligibility_snapshot ?? {});

    const props: DriverAssignmentProps = {
      id: row.id,
      tenantId: row.tenant_id,
      tripId: row.trip_id,
      driverId: row.driver_id,
      effectiveFrom: new Date(row.effective_from),
      effectiveTo: row.effective_to ? new Date(row.effective_to) : undefined,
      status: row.status,
      eligibilitySnapshot: snapshot,
      assignedBy: row.assigned_by ?? undefined,
      reason: row.reason ?? undefined,
      createdAt: new Date(row.created_at),
    };
    return DriverAssignment.reconstitute(props);
  }

  private mapToVehicleAssignment(row: VehicleAssignmentRow): VehicleAssignment {
    const props: VehicleAssignmentProps = {
      id: row.id,
      tenantId: row.tenant_id,
      tripId: row.trip_id,
      vehicleId: row.vehicle_id,
      effectiveFrom: new Date(row.effective_from),
      effectiveTo: row.effective_to ? new Date(row.effective_to) : undefined,
      status: row.status,
      capacitySnapshot: Number(row.capacity_snapshot),
      assignedBy: row.assigned_by ?? undefined,
      reason: row.reason ?? undefined,
      createdAt: new Date(row.created_at),
    };
    return VehicleAssignment.reconstitute(props);
  }
}
