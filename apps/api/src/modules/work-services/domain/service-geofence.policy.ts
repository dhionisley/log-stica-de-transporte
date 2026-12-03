import {
  type GeofenceEscalationLevel,
  WorkServiceDomainError,
} from './work-service.types';

export const DEFAULT_EARLY_START_WINDOW_MINUTES = 15;

export interface GeofenceEscalationPolicyConfig {
  notifyAfterSeconds: number;
  escalateAfterSeconds: number;
  notifySupervisor: boolean;
  notifyClientCompany: boolean;
  autoBlameProhibited: true;
}

export const DEFAULT_GEOFENCE_ESCALATION_POLICY: GeofenceEscalationPolicyConfig = {
  notifyAfterSeconds: 300,
  escalateAfterSeconds: 900,
  notifySupervisor: true,
  notifyClientCompany: true,
  autoBlameProhibited: true,
};

export interface EscalationDecision {
  level: GeofenceEscalationLevel;
  blameAssigned: false;
}

export function assertStartWindowAllowed(
  startsAt: Date,
  effectiveAt: Date,
  earlyStartWindowMinutes: number = DEFAULT_EARLY_START_WINDOW_MINUTES,
): void {
  const earliestAllowedMs = startsAt.getTime() - earlyStartWindowMinutes * 60 * 1000;
  if (effectiveAt.getTime() < earliestAllowedMs) {
    throw new WorkServiceDomainError(
      `Cannot start work service before allowed start window (${earlyStartWindowMinutes} min prior to startsAt)`,
      'EARLY_START_NOT_ALLOWED',
    );
  }
}

export function assertCompletionWindowAllowed(
  endsAt: Date,
  effectiveAt: Date,
  hasAdminException: boolean,
): void {
  if (!hasAdminException && effectiveAt.getTime() < endsAt.getTime()) {
    throw new WorkServiceDomainError(
      'Cannot complete work service before scheduled endsAt without an audited admin exception',
      'EARLY_COMPLETION_NOT_ALLOWED',
    );
  }
}

/**
 * Avalia o escalonamento configurável em saída de geofence durante serviço ACTIVE.
 * Invariante de domínio: NUNCA atribui culpa automaticamente (blameAssigned é sempre false).
 */
export function evaluateGeofenceExitEscalation(
  outsideDurationSeconds: number,
  policy: GeofenceEscalationPolicyConfig = DEFAULT_GEOFENCE_ESCALATION_POLICY,
): EscalationDecision {
  if (
    policy.notifyClientCompany &&
    outsideDurationSeconds >= policy.escalateAfterSeconds
  ) {
    return { level: 'ESCALATE_CLIENT', blameAssigned: false };
  }

  if (
    policy.notifySupervisor &&
    outsideDurationSeconds >= policy.notifyAfterSeconds
  ) {
    return { level: 'NOTIFY_SUPERVISOR', blameAssigned: false };
  }

  return { level: 'NONE', blameAssigned: false };
}

export interface PolygonCoordinate {
  latitude: number;
  longitude: number;
}

/**
 * Ray-casting puro para validação unitária de contenção em polígono (latitude/longitude).
 */
export function isPointInsidePolygon(
  point: PolygonCoordinate,
  polygon: PolygonCoordinate[],
): boolean {
  if (polygon.length < 3) {
    return false;
  }

  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i].longitude;
    const yi = polygon[i].latitude;
    const xj = polygon[j].longitude;
    const yj = polygon[j].latitude;

    const intersect =
      yi > point.latitude !== yj > point.latitude &&
      point.longitude < ((xj - xi) * (point.latitude - yi)) / (yj - yi) + xi;
    if (intersect) {
      inside = !inside;
    }
  }
  return inside;
}
