import type { MatrixPoint, TravelTimeMatrixEntry } from './travel-time-matrix.entity';

export interface ComputeMatrixResult {
  provider: string;
  trafficContext: string;
  entries: TravelTimeMatrixEntry[];
}

export interface RouteEstimate {
  provider: string;
  distanceMeters: number;
  durationSeconds: number;
}

/**
 * OPT-08: Abstração de provider de roteirização/matriz de tempo.
 * Nenhuma implementação de Google/Mapbox/HERE/OSM entra nas regras de domínio.
 */
export interface IRoutingProviderPort {
  readonly providerName: string;
  computeMatrix(points: MatrixPoint[]): Promise<ComputeMatrixResult>;
  estimateRoute(waypoints: MatrixPoint[]): Promise<RouteEstimate>;
}

export const ROUTING_PROVIDER_PORT_TOKEN = Symbol('IRoutingProviderPort');
