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
import { HaversineRoutingProviderAdapter } from './haversine-routing-provider.adapter';

export type OsrmFetchLike = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

interface OsrmTableResponse {
  code?: string;
  distances?: Array<Array<number | null>>;
  durations?: Array<Array<number | null>>;
}

interface OsrmRouteResponse {
  code?: string;
  routes?: Array<{ distance: number; duration: number }>;
}

/**
 * Adaptador OSRM de produção para `IRoutingProviderPort` (OPT-08).
 * Mantém degradação graciosa obrigatória (Princípio 8 de observability-dr.md):
 * se o servidor OSRM estiver fora ou der timeout, faz fallback automático e explícito
 * para `HaversineRoutingProviderAdapter` sinalizando `OSRM_FALLBACK_GEODESIC`.
 */
@Injectable()
export class OsrmRoutingProviderAdapter implements IRoutingProviderPort {
  readonly providerName = 'OSRM_DRIVING';
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: OsrmFetchLike;
  private readonly fallback: HaversineRoutingProviderAdapter;

  constructor(options?: {
    baseUrl?: string;
    timeoutMs?: number;
    fetchImpl?: OsrmFetchLike;
    fallback?: HaversineRoutingProviderAdapter;
  }) {
    this.baseUrl = (options?.baseUrl ?? process.env.OSRM_BASE_URL ?? 'http://127.0.0.1:5000').replace(
      /\/+$/,
      '',
    );
    this.timeoutMs = options?.timeoutMs ?? Number(process.env.OSRM_TIMEOUT_MS ?? 4000);
    this.fetchImpl = options?.fetchImpl ?? (globalThis.fetch as unknown as OsrmFetchLike);
    this.fallback = options?.fallback ?? new HaversineRoutingProviderAdapter();
  }

  async computeMatrix(points: MatrixPoint[]): Promise<ComputeMatrixResult> {
    if (points.length === 0) {
      return { provider: this.providerName, trafficContext: 'OSRM_ROAD_NETWORK', entries: [] };
    }

    const coords = points.map((p) => `${p.longitude},${p.latitude}`).join(';');
    const url = `${this.baseUrl}/table/v1/driving/${coords}?annotations=distance,duration`;

    try {
      const resp = await this.fetchImpl(url, {
        method: 'GET',
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (!resp.ok) {
        return this.fallbackMatrix(points);
      }

      const data = (await resp.json()) as OsrmTableResponse;
      if (data.code !== 'Ok' || !Array.isArray(data.distances) || !Array.isArray(data.durations)) {
        return this.fallbackMatrix(points);
      }

      const entries: TravelTimeMatrixEntry[] = [];
      for (let i = 0; i < points.length; i++) {
        for (let j = 0; j < points.length; j++) {
          const dist = data.distances[i]?.[j];
          const dur = data.durations[i]?.[j];
          if (typeof dist !== 'number' || typeof dur !== 'number') {
            return this.fallbackMatrix(points);
          }
          entries.push({
            originId: points[i].pointId,
            destinationId: points[j].pointId,
            distanceMeters: Math.max(0, Math.round(dist)),
            durationSeconds: Math.max(0, Math.round(dur)),
          });
        }
      }

      return {
        provider: this.providerName,
        trafficContext: 'OSRM_ROAD_NETWORK',
        entries,
      };
    } catch {
      return this.fallbackMatrix(points);
    }
  }

  async estimateRoute(waypoints: MatrixPoint[]): Promise<RouteEstimate> {
    if (waypoints.length < 2) {
      return { provider: this.providerName, distanceMeters: 0, durationSeconds: 0 };
    }

    const coords = waypoints.map((p) => `${p.longitude},${p.latitude}`).join(';');
    const url = `${this.baseUrl}/route/v1/driving/${coords}?overview=false`;

    try {
      const resp = await this.fetchImpl(url, {
        method: 'GET',
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (!resp.ok) {
        return this.fallback.estimateRoute(waypoints);
      }

      const data = (await resp.json()) as OsrmRouteResponse;
      const best = data.routes?.[0];
      if (data.code !== 'Ok' || !best) {
        return this.fallback.estimateRoute(waypoints);
      }

      return {
        provider: this.providerName,
        distanceMeters: Math.max(0, Math.round(best.distance)),
        durationSeconds: Math.max(0, Math.round(best.duration)),
      };
    } catch {
      return this.fallback.estimateRoute(waypoints);
    }
  }

  private async fallbackMatrix(points: MatrixPoint[]): Promise<ComputeMatrixResult> {
    const fb = await this.fallback.computeMatrix(points);
    return {
      provider: `${this.providerName}_FALLBACK`,
      trafficContext: 'OSRM_FALLBACK_GEODESIC',
      entries: fb.entries,
    };
  }
}
