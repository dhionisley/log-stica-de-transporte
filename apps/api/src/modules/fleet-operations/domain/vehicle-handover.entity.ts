import { randomUUID } from 'node:crypto';
import {
  type HandoverDamageItem,
  type HandoverDivergenceSeverity,
  type HandoverDivergenceType,
  type HandoverStatus,
  FleetOperationsDomainError,
} from './fleet-operations.types';

export interface HandoverRecordSnapshot {
  id: string;
  recordType: 'OUTGOING' | 'INCOMING';
  driverId: string;
  odometer: number;
  fuelLevel: number;
  damages: HandoverDamageItem[];
  recordedAt: Date;
}

export interface DetectedDivergence {
  divergenceType: HandoverDivergenceType;
  description: string;
  severity: HandoverDivergenceSeverity;
}

export interface VehicleHandoverProps {
  id: string;
  tenantId: string;
  vehicleId: string;
  outgoingDriverId: string;
  incomingDriverId: string;
  status: HandoverStatus;
  openedAt: Date;
  completedAt?: Date;
  version: number;
}

export function detectHandoverDivergences(
  outgoing: HandoverRecordSnapshot,
  incoming: HandoverRecordSnapshot,
): DetectedDivergence[] {
  const divergences: DetectedDivergence[] = [];

  if (incoming.odometer < outgoing.odometer) {
    divergences.push({
      divergenceType: 'ODOMETER_MISMATCH',
      description: `Incoming odometer (${incoming.odometer} km) is lower than outgoing (${outgoing.odometer} km)`,
      severity: 'HIGH',
    });
  } else if (incoming.odometer - outgoing.odometer > 5) {
    divergences.push({
      divergenceType: 'ODOMETER_MISMATCH',
      description: `Odometer jumped by ${incoming.odometer - outgoing.odometer} km between outgoing and incoming handover`,
      severity: 'MEDIUM',
    });
  }

  const fuelDiff = Math.abs(incoming.fuelLevel - outgoing.fuelLevel);
  if (fuelDiff > 10) {
    divergences.push({
      divergenceType: 'FUEL_LEVEL_MISMATCH',
      description: `Fuel level mismatch: outgoing=${outgoing.fuelLevel}%, incoming=${incoming.fuelLevel}%`,
      severity: fuelDiff >= 25 ? 'HIGH' : 'MEDIUM',
    });
  }

  const outgoingAreas = new Set(outgoing.damages.map((d) => `${d.area.trim().toLowerCase()}:${d.description.trim().toLowerCase()}`));
  for (const dmg of incoming.damages) {
    const key = `${dmg.area.trim().toLowerCase()}:${dmg.description.trim().toLowerCase()}`;
    if (!outgoingAreas.has(key)) {
      divergences.push({
        divergenceType: 'NEW_DAMAGE_REPORTED',
        description: `New damage reported on ${dmg.area}: ${dmg.description}`,
        severity: 'HIGH',
      });
    }
  }

  return divergences;
}

export class VehicleHandover {
  private constructor(private props: VehicleHandoverProps) {}

  static open(input: {
    id?: string;
    tenantId: string;
    vehicleId: string;
    outgoingDriverId: string;
    incomingDriverId: string;
    now?: Date;
  }): VehicleHandover {
    if (input.outgoingDriverId === input.incomingDriverId) {
      throw new FleetOperationsDomainError(
        'Outgoing and incoming drivers must be different',
        'SAME_HANDOVER_DRIVERS',
      );
    }

    return new VehicleHandover({
      id: input.id ?? randomUUID(),
      tenantId: input.tenantId,
      vehicleId: input.vehicleId,
      outgoingDriverId: input.outgoingDriverId,
      incomingDriverId: input.incomingDriverId,
      status: 'OPEN',
      openedAt: input.now ?? new Date(),
      version: 1,
    });
  }

  static reconstitute(props: VehicleHandoverProps): VehicleHandover {
    return new VehicleHandover(props);
  }

  get id(): string {
    return this.props.id;
  }

  get tenantId(): string {
    return this.props.tenantId;
  }

  get vehicleId(): string {
    return this.props.vehicleId;
  }

  get outgoingDriverId(): string {
    return this.props.outgoingDriverId;
  }

  get incomingDriverId(): string {
    return this.props.incomingDriverId;
  }

  get status(): HandoverStatus {
    return this.props.status;
  }

  get openedAt(): Date {
    return this.props.openedAt;
  }

  get completedAt(): Date | undefined {
    return this.props.completedAt;
  }

  get version(): number {
    return this.props.version;
  }

  markOutgoingRecorded(driverId: string): void {
    if (driverId !== this.props.outgoingDriverId) {
      throw new FleetOperationsDomainError(
        'Only the outgoing driver can submit the outgoing handover record',
        'WRONG_HANDOVER_DRIVER',
      );
    }
    if (this.props.status !== 'OPEN') {
      throw new FleetOperationsDomainError(
        `Cannot record outgoing handover in status ${this.props.status}`,
        'INVALID_HANDOVER_STATE',
      );
    }
    this.props.status = 'OUTGOING_RECORDED';
  }

  completeWithComparison(
    incomingDriverId: string,
    divergencesCount: number,
    now: Date = new Date(),
  ): void {
    if (incomingDriverId !== this.props.incomingDriverId) {
      throw new FleetOperationsDomainError(
        'Only the incoming driver can submit the incoming handover record',
        'WRONG_HANDOVER_DRIVER',
      );
    }
    if (this.props.status !== 'OUTGOING_RECORDED') {
      throw new FleetOperationsDomainError(
        `Outgoing record must be submitted before incoming record (current: ${this.props.status})`,
        'INVALID_HANDOVER_STATE',
      );
    }
    this.props.status = divergencesCount > 0 ? 'COMPLETED_WITH_DIVERGENCE' : 'COMPLETED';
    this.props.completedAt = now;
  }
}
