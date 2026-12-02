import type { WorkService } from './work-service.entity';

export type ConflictType = 'TIME_OVERLAP' | 'INSUFFICIENT_TRAVEL_TIME';

export interface SchedulingConflict {
  type: ConflictType;
  conflictingServiceId: string;
  message: string;
  requiredGapMinutes?: number;
  actualGapMinutes?: number;
}

export interface SchedulingConflictResult {
  hasConflict: boolean;
  conflicts: SchedulingConflict[];
}

export interface CandidateWorkServiceWindow {
  id?: string;
  employeeId: string;
  locationId: string;
  startsAt: Date;
  endsAt: Date;
}

export interface TravelTimeEstimator {
  estimateMinutes(fromLocationId: string, toLocationId: string): number;
}

export const DEFAULT_DIFFERENT_LOCATION_TRAVEL_MINUTES = 60;

export const defaultTravelTimeEstimator: TravelTimeEstimator = {
  estimateMinutes(fromLocationId: string, toLocationId: string): number {
    return fromLocationId === toLocationId ? 0 : DEFAULT_DIFFERENT_LOCATION_TRAVEL_MINUTES;
  },
};

export class SchedulingConflictDetector {
  /**
   * Detecta sobreposições de horário e violações de tempo mínimo de deslocamento
   * entre serviços ativos (`ACCEPTED` ou `OFFERED` não expirado) do mesmo colaborador.
   */
  static detect(
    candidate: CandidateWorkServiceWindow,
    existingServices: WorkService[],
    atDate: Date = new Date(),
    travelTimeEstimator: TravelTimeEstimator = defaultTravelTimeEstimator,
  ): SchedulingConflictResult {
    const conflicts: SchedulingConflict[] = [];

    for (const existing of existingServices) {
      if (candidate.id && existing.id === candidate.id) {
        continue;
      }
      if (existing.employeeId !== candidate.employeeId) {
        continue;
      }

      const status = existing.effectiveStatus(atDate);
      if (status !== 'ACCEPTED' && status !== 'OFFERED') {
        continue;
      }

      const cStart = candidate.startsAt.getTime();
      const cEnd = candidate.endsAt.getTime();
      const eStart = existing.startsAt.getTime();
      const eEnd = existing.endsAt.getTime();

      // 1. Sobreposição direta de intervalos [start, end)
      if (cStart < eEnd && eStart < cEnd) {
        conflicts.push({
          type: 'TIME_OVERLAP',
          conflictingServiceId: existing.id,
          message: `Work service overlaps with existing service ${existing.id}`,
        });
        continue;
      }

      // 2. Verificação de tempo mínimo de deslocamento entre locais distintos
      if (cStart >= eEnd) {
        const requiredGapMinutes = travelTimeEstimator.estimateMinutes(
          existing.locationId,
          candidate.locationId,
        );
        const actualGapMinutes = Math.floor((cStart - eEnd) / 60000);
        if (actualGapMinutes < requiredGapMinutes) {
          conflicts.push({
            type: 'INSUFFICIENT_TRAVEL_TIME',
            conflictingServiceId: existing.id,
            requiredGapMinutes,
            actualGapMinutes,
            message: `Insufficient travel time (${actualGapMinutes}m < ${requiredGapMinutes}m) after service ${existing.id}`,
          });
        }
      } else if (eStart >= cEnd) {
        const requiredGapMinutes = travelTimeEstimator.estimateMinutes(
          candidate.locationId,
          existing.locationId,
        );
        const actualGapMinutes = Math.floor((eStart - cEnd) / 60000);
        if (actualGapMinutes < requiredGapMinutes) {
          conflicts.push({
            type: 'INSUFFICIENT_TRAVEL_TIME',
            conflictingServiceId: existing.id,
            requiredGapMinutes,
            actualGapMinutes,
            message: `Insufficient travel time (${actualGapMinutes}m < ${requiredGapMinutes}m) before service ${existing.id}`,
          });
        }
      }
    }

    return {
      hasConflict: conflicts.length > 0,
      conflicts,
    };
  }
}
