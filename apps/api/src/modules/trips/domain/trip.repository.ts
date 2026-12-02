import type { PoolClient } from 'pg';
import type { Trip } from './trip.entity';
import type { TripStop } from './trip-stop.entity';
import type { TripPassenger } from './trip-passenger.entity';
import type { DriverAssignment, VehicleAssignment } from './trip-assignments.entity';
import type { SegmentCapacityProjection, TripStatus } from './trip.types';

export interface ListTripsFilter {
  clientCompanyId?: string;
  status?: TripStatus;
  fromDate?: Date;
  toDate?: Date;
  limit?: number;
  offset?: number;
}

export interface ITripRepository {
  saveTrip(trip: Trip, client?: PoolClient): Promise<void>;
  findTripById(
    id: string,
    scopedClientCompanyId?: string,
    client?: PoolClient,
  ): Promise<Trip | null>;
  listTrips(
    filter?: ListTripsFilter,
    client?: PoolClient,
  ): Promise<{ items: Trip[]; total: number }>;

  saveStops(stops: TripStop[], client?: PoolClient): Promise<void>;
  saveStop(stop: TripStop, client?: PoolClient): Promise<void>;
  findStopById(tripId: string, stopId: string, client?: PoolClient): Promise<TripStop | null>;
  listStops(tripId: string, client?: PoolClient): Promise<TripStop[]>;

  savePassengers(passengers: TripPassenger[], client?: PoolClient): Promise<void>;
  listPassengers(tripId: string, client?: PoolClient): Promise<TripPassenger[]>;

  saveDriverAssignment(assignment: DriverAssignment, client?: PoolClient): Promise<void>;
  findActiveDriverAssignment(tripId: string, client?: PoolClient): Promise<DriverAssignment | null>;
  listDriverAssignments(tripId: string, client?: PoolClient): Promise<DriverAssignment[]>;
  findOverlappingConfirmedTripsForDriver(
    driverId: string,
    excludeTripId: string,
    windowStart: Date,
    windowEnd: Date,
    client?: PoolClient,
  ): Promise<string[]>;

  saveVehicleAssignment(assignment: VehicleAssignment, client?: PoolClient): Promise<void>;
  findActiveVehicleAssignment(tripId: string, client?: PoolClient): Promise<VehicleAssignment | null>;
  listVehicleAssignments(tripId: string, client?: PoolClient): Promise<VehicleAssignment[]>;
  findOverlappingConfirmedTripsForVehicle(
    vehicleId: string,
    excludeTripId: string,
    windowStart: Date,
    windowEnd: Date,
    client?: PoolClient,
  ): Promise<string[]>;

  replaceSegmentCapacities(
    tenantId: string,
    tripId: string,
    segments: SegmentCapacityProjection[],
    client?: PoolClient,
  ): Promise<void>;
  listSegmentCapacities(
    tripId: string,
    client?: PoolClient,
  ): Promise<SegmentCapacityProjection[]>;
}

export const TRIP_REPOSITORY_TOKEN = Symbol('ITripRepository');
