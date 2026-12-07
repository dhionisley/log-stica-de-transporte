import { randomUUID } from 'node:crypto';
import {
  type EmergencyInitiatorType,
  type EmergencyStatus,
  SafetyDomainError,
} from './safety.types';

export interface EmergencySosProps {
  id: string;
  tenantId: string;
  clientEventId: string;
  initiatorType: EmergencyInitiatorType;
  initiatorId: string;
  tripId?: string;
  workServiceId?: string;
  vehicleId?: string;
  driverId?: string;
  status: EmergencyStatus;
  priority: 'CRITICAL';
  activatedAt: Date;
  latitude?: number;
  longitude?: number;
  resolvedAt?: Date;
  resolutionNote?: string;
  closedAt?: Date;
  version: number;
}

export class EmergencySos {
  private constructor(private props: EmergencySosProps) {}

  static activate(input: {
    id?: string;
    tenantId: string;
    clientEventId: string;
    initiatorType: EmergencyInitiatorType;
    initiatorId: string;
    tripId?: string;
    workServiceId?: string;
    vehicleId?: string;
    driverId?: string;
    latitude?: number;
    longitude?: number;
    now?: Date;
  }): EmergencySos {
    return new EmergencySos({
      id: input.id ?? randomUUID(),
      tenantId: input.tenantId,
      clientEventId: input.clientEventId,
      initiatorType: input.initiatorType,
      initiatorId: input.initiatorId,
      tripId: input.tripId,
      workServiceId: input.workServiceId,
      vehicleId: input.vehicleId,
      driverId: input.driverId,
      status: 'ACTIVE',
      priority: 'CRITICAL',
      activatedAt: input.now ?? new Date(),
      latitude: input.latitude,
      longitude: input.longitude,
      version: 1,
    });
  }

  static reconstitute(props: EmergencySosProps): EmergencySos {
    return new EmergencySos(props);
  }

  get id(): string {
    return this.props.id;
  }

  get tenantId(): string {
    return this.props.tenantId;
  }

  get clientEventId(): string {
    return this.props.clientEventId;
  }

  get initiatorType(): EmergencyInitiatorType {
    return this.props.initiatorType;
  }

  get initiatorId(): string {
    return this.props.initiatorId;
  }

  get tripId(): string | undefined {
    return this.props.tripId;
  }

  get workServiceId(): string | undefined {
    return this.props.workServiceId;
  }

  get vehicleId(): string | undefined {
    return this.props.vehicleId;
  }

  get driverId(): string | undefined {
    return this.props.driverId;
  }

  get status(): EmergencyStatus {
    return this.props.status;
  }

  get priority(): 'CRITICAL' {
    return this.props.priority;
  }

  get activatedAt(): Date {
    return this.props.activatedAt;
  }

  get latitude(): number | undefined {
    return this.props.latitude;
  }

  get longitude(): number | undefined {
    return this.props.longitude;
  }

  get resolvedAt(): Date | undefined {
    return this.props.resolvedAt;
  }

  get resolutionNote(): string | undefined {
    return this.props.resolutionNote;
  }

  get closedAt(): Date | undefined {
    return this.props.closedAt;
  }

  get version(): number {
    return this.props.version;
  }

  acknowledge(): void {
    if (this.props.status === 'CLOSED' || this.props.status === 'RESOLVED') {
      throw new SafetyDomainError(
        `Cannot acknowledge emergency in status ${this.props.status}`,
        'INVALID_EMERGENCY_TRANSITION',
      );
    }
    this.props.status = 'HANDLING';
  }

  resolve(resolutionNote: string, now: Date = new Date()): void {
    if (this.props.status !== 'ACTIVE' && this.props.status !== 'HANDLING') {
      throw new SafetyDomainError(
        `Cannot resolve emergency in status ${this.props.status}`,
        'INVALID_EMERGENCY_TRANSITION',
      );
    }
    if (!resolutionNote || resolutionNote.trim().length < 3) {
      throw new SafetyDomainError(
        'Emergency resolution note is required (min 3 chars)',
        'EMERGENCY_RESOLUTION_REQUIRED',
      );
    }
    this.props.status = 'RESOLVED';
    this.props.resolvedAt = now;
    this.props.resolutionNote = resolutionNote.trim();
  }

  close(now: Date = new Date()): void {
    if (this.props.status !== 'RESOLVED' || !this.props.resolutionNote) {
      throw new SafetyDomainError(
        'Emergency closure requires formal resolution first',
        'EMERGENCY_RESOLUTION_REQUIRED',
      );
    }
    this.props.status = 'CLOSED';
    this.props.closedAt = now;
  }
}
