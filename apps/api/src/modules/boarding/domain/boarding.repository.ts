import type { PoolClient } from 'pg';
import type { Boarding } from './boarding.entity';
import type { Dropoff } from './dropoff.entity';
import type { PickupWait } from './pickup-wait.entity';
import type { PassengerCancellation } from './passenger-cancellation.entity';

export interface BoardingEventRecord {
  id: string;
  tenantId: string;
  boardingId: string;
  eventType: string;
  actorType: 'DRIVER' | 'PASSENGER' | 'ADMIN';
  actorId?: string;
  recordedAtDevice?: Date;
  receivedAtServer: Date;
  metadata: Record<string, unknown>;
}

export interface BoardingDisputeRecord {
  id: string;
  tenantId: string;
  boardingId: string;
  openedBy?: string;
  reason: string;
  status: 'OPEN' | 'RESOLVED' | 'DISMISSED';
  openedAt: Date;
}

export interface DropoffEventRecord {
  id: string;
  tenantId: string;
  dropoffId: string;
  eventType: string;
  actorType: 'DRIVER' | 'PASSENGER' | 'ADMIN';
  actorId?: string;
  recordedAtDevice?: Date;
  receivedAtServer: Date;
  metadata: Record<string, unknown>;
}

export interface TripPassengerContext {
  id: string;
  tenantId: string;
  tripId: string;
  employeeId: string;
  status: string;
  plannedStartAt: Date;
  pickupPlannedArrivalAt?: Date;
}

export interface IBoardingRepository {
  findTripPassengerContext(tripPassengerId: string, client?: PoolClient): Promise<TripPassengerContext | null>;
  updateTripPassengerStatus(tripPassengerId: string, status: string, client?: PoolClient): Promise<void>;

  findBoardingByPassenger(tripPassengerId: string, client?: PoolClient): Promise<Boarding | null>;
  saveBoarding(boarding: Boarding, client?: PoolClient): Promise<void>;
  appendBoardingEvent(event: BoardingEventRecord, client?: PoolClient): Promise<void>;
  saveBoardingDispute(dispute: BoardingDisputeRecord, client?: PoolClient): Promise<void>;
  listBoardingDisputes(boardingId: string, client?: PoolClient): Promise<BoardingDisputeRecord[]>;

  findPickupWaitByPassenger(tripPassengerId: string, client?: PoolClient): Promise<PickupWait | null>;
  savePickupWait(wait: PickupWait, client?: PoolClient): Promise<void>;

  savePassengerCancellation(cancellation: PassengerCancellation, client?: PoolClient): Promise<void>;

  findDropoffByPassenger(tripPassengerId: string, client?: PoolClient): Promise<Dropoff | null>;
  saveDropoff(dropoff: Dropoff, client?: PoolClient): Promise<void>;
  appendDropoffEvent(event: DropoffEventRecord, client?: PoolClient): Promise<void>;
}

export const BOARDING_REPOSITORY_TOKEN = Symbol('IBoardingRepository');
