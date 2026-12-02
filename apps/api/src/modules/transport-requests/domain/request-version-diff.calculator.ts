import type { TransportRequestVersion } from './transport-request-version.entity';

export interface FieldChangeDiff {
  fieldPath: string;
  oldValue: unknown;
  newValue: unknown;
}

export class RequestVersionDiffCalculator {
  static computeDiff(
    previous: TransportRequestVersion,
    next: TransportRequestVersion,
  ): FieldChangeDiff[] {
    const diffs: FieldChangeDiff[] = [];

    const prevPickupAt = previous.requestedPickupAt.toISOString();
    const nextPickupAt = next.requestedPickupAt.toISOString();
    if (prevPickupAt !== nextPickupAt) {
      diffs.push({
        fieldPath: 'requestedPickupAt',
        oldValue: prevPickupAt,
        newValue: nextPickupAt,
      });
    }

    const prevArrivalAt = previous.requestedArrivalAt?.toISOString() ?? null;
    const nextArrivalAt = next.requestedArrivalAt?.toISOString() ?? null;
    if (prevArrivalAt !== nextArrivalAt) {
      diffs.push({
        fieldPath: 'requestedArrivalAt',
        oldValue: prevArrivalAt,
        newValue: nextArrivalAt,
      });
    }

    const prevPickupLoc = previous.pickupLocationId ?? null;
    const nextPickupLoc = next.pickupLocationId ?? null;
    if (prevPickupLoc !== nextPickupLoc) {
      diffs.push({
        fieldPath: 'pickupLocationId',
        oldValue: prevPickupLoc,
        newValue: nextPickupLoc,
      });
    }

    const prevDestLoc = previous.destinationLocationId ?? null;
    const nextDestLoc = next.destinationLocationId ?? null;
    if (prevDestLoc !== nextDestLoc) {
      diffs.push({
        fieldPath: 'destinationLocationId',
        oldValue: prevDestLoc,
        newValue: nextDestLoc,
      });
    }

    // Diff de passageiros por employeeId
    const prevPassengers = new Map(previous.passengers.map((p) => [p.employeeId, p]));
    const nextPassengers = new Map(next.passengers.map((p) => [p.employeeId, p]));

    for (const [employeeId, prevP] of prevPassengers.entries()) {
      const nextP = nextPassengers.get(employeeId);
      if (!nextP) {
        diffs.push({
          fieldPath: `passengers.${employeeId}`,
          oldValue: {
            employeeId: prevP.employeeId,
            pickupLocationId: prevP.pickupLocationId ?? null,
            destinationLocationId: prevP.destinationLocationId ?? null,
            specialRequirements: prevP.specialRequirements,
          },
          newValue: null,
        });
      } else {
        const prevSerialized = JSON.stringify({
          pickupLocationId: prevP.pickupLocationId ?? null,
          destinationLocationId: prevP.destinationLocationId ?? null,
          specialRequirements: prevP.specialRequirements,
        });
        const nextSerialized = JSON.stringify({
          pickupLocationId: nextP.pickupLocationId ?? null,
          destinationLocationId: nextP.destinationLocationId ?? null,
          specialRequirements: nextP.specialRequirements,
        });
        if (prevSerialized !== nextSerialized) {
          diffs.push({
            fieldPath: `passengers.${employeeId}`,
            oldValue: JSON.parse(prevSerialized),
            newValue: JSON.parse(nextSerialized),
          });
        }
      }
    }

    for (const [employeeId, nextP] of nextPassengers.entries()) {
      if (!prevPassengers.has(employeeId)) {
        diffs.push({
          fieldPath: `passengers.${employeeId}`,
          oldValue: null,
          newValue: {
            employeeId: nextP.employeeId,
            pickupLocationId: nextP.pickupLocationId ?? null,
            destinationLocationId: nextP.destinationLocationId ?? null,
            specialRequirements: nextP.specialRequirements,
          },
        });
      }
    }

    return diffs;
  }
}
