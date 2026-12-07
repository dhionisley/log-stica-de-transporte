import { Injectable } from '@nestjs/common';
import type {
  ComputeMatrixResult,
  IRoutingProviderPort,
  RouteEstimate,
} from '../domain/routing-provider.port';
import type {
  MatrixPoint,
  TravelTimeMatrixEntry,
} from '../domain/travel-time-matrix.entity';

const EARTH_RADIUS_METERS = 6_371_000;
const ROAD_CIRCUITY_FACTOR = 1.25;
const AVERAGE_URBAN_SPEED_MPS = 9.72; // ~35 km/h

function toRadians(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function haversineMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const dLat = toRadians(lat2 - lat1);
  const dLon = toRadians(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRadians(lat1)) *
      Math.cos(toRadians(lat2)) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_METERS * c;
}

/**
 * Adaptador determinístico geodésico (Haversine * fator de sinuosidade rodoviária).
 * Funciona offline e sem dependência de providers externos de mapa (OPT-08).
 */
@Injectable()
export class HaversineRoutingProviderAdapter implements IRoutingProviderPort {
  readonly providerName = 'HAVERSINE_GEODESIC';
  readonly trafficContext = 'ESTIMATED_GEODESIC';

  async computeMatrix(points: MatrixPoint[]): Promise<ComputeMatrixResult> {
    const entries: TravelTimeMatrixEntry[] = [];

    for (const origin of points) {
      for (const destination of points) {
        if (origin.pointId === destination.pointId) {
          entries.push({
            originId: origin.pointId,
            destinationId: destination.pointId,
            distanceMeters: 0,
            durationSeconds: 0,
          });
          continue;
        }
        const straightMeters = haversineMeters(
          origin.latitude,
          origin.longitude,
          destination.latitude,
          destination.longitude,
        );
        const distanceMeters = Math.round(straightMeters * ROAD_CIRCUITY_FACTOR);
        const durationSeconds = Math.max(
          1,
          Math.round(distanceMeters / AVERAGE_URBAN_SPEED_MPS),
        );
        entries.push({
          originId: origin.pointId,
          destinationId: destination.pointId,
          distanceMeters,
          durationSeconds,
        });
      }
    }

    return {
      provider: this.providerName,
      trafficContext: this.trafficContext,
      entries,
    };
  }

  async estimateRoute(waypoints: MatrixPoint[]): Promise<RouteEstimate> {
    if (waypoints.length < 2) {
      return {
        provider: this.providerName,
        distanceMeters: 0,
        durationSeconds: 0,
      };
    }

    let totalDistance = 0;
    let totalDuration = 0;
    for (let i = 0; i < waypoints.length - 1; i++) {
      const a = waypoints[i];
      const b = waypoints[i + 1];
      const straightMeters = haversineMeters(
        a.latitude,
        a.longitude,
        b.latitude,
        b.longitude,
      );
      const legDistance = Math.round(straightMeters * ROAD_CIRCUITY_FACTOR);
      const legDuration =
        legDistance === 0 ? 0 : Math.max(1, Math.round(legDistance / AVERAGE_URBAN_SPEED_MPS));
      totalDistance += legDistance;
      totalDuration += legDuration;
    }

    return {
      provider: this.providerName,
      distanceMeters: totalDistance,
      durationSeconds: totalDuration,
    };
  }
}
