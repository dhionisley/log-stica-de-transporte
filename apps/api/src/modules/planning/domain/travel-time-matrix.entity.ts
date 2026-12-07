import { createHash, randomUUID } from 'node:crypto';

export interface MatrixPoint {
  pointId: string;
  latitude: number;
  longitude: number;
}

export interface TravelTimeMatrixEntry {
  originId: string;
  destinationId: string;
  distanceMeters: number;
  durationSeconds: number;
}

export interface TravelTimeMatrixProps {
  id: string;
  tenantId: string;
  originDestHash: string;
  provider: string;
  trafficContext: string;
  pointCount: number;
  entries: TravelTimeMatrixEntry[];
  generatedAt: Date;
  expiresAt: Date;
  createdAt: Date;
}

export interface CreateTravelTimeMatrixInput {
  tenantId: string;
  points: MatrixPoint[];
  provider: string;
  trafficContext?: string;
  entries: TravelTimeMatrixEntry[];
  ttlSeconds?: number;
  now?: Date;
}

export class TravelTimeMatrix {
  private readonly lookupMap: Map<string, TravelTimeMatrixEntry>;

  private constructor(private readonly props: TravelTimeMatrixProps) {
    this.lookupMap = new Map<string, TravelTimeMatrixEntry>();
    for (const entry of props.entries) {
      this.lookupMap.set(`${entry.originId}::${entry.destinationId}`, entry);
    }
  }

  static computeInputHash(
    points: MatrixPoint[],
    provider: string,
    trafficContext: string,
  ): string {
    const canonicalPoints = [...points]
      .sort((a, b) => a.pointId.localeCompare(b.pointId))
      .map((p) => ({
        id: p.pointId,
        lat: Number(p.latitude.toFixed(6)),
        lng: Number(p.longitude.toFixed(6)),
      }));
    const canonical = JSON.stringify({
      provider,
      trafficContext,
      points: canonicalPoints,
    });
    return createHash('sha256').update(canonical).digest('hex');
  }

  static create(input: CreateTravelTimeMatrixInput): TravelTimeMatrix {
    if (input.points.length === 0) {
      throw new Error('TravelTimeMatrix requires at least one point');
    }
    const now = input.now ?? new Date();
    const ttlSeconds = input.ttlSeconds ?? 900;
    if (ttlSeconds <= 0) {
      throw new Error('TravelTimeMatrix ttlSeconds must be > 0');
    }
    const trafficContext = input.trafficContext ?? 'ESTIMATED_GEODESIC';
    const originDestHash = TravelTimeMatrix.computeInputHash(
      input.points,
      input.provider,
      trafficContext,
    );

    return new TravelTimeMatrix({
      id: randomUUID(),
      tenantId: input.tenantId,
      originDestHash,
      provider: input.provider,
      trafficContext,
      pointCount: input.points.length,
      entries: [...input.entries],
      generatedAt: now,
      expiresAt: new Date(now.getTime() + ttlSeconds * 1000),
      createdAt: now,
    });
  }

  static reconstitute(props: TravelTimeMatrixProps): TravelTimeMatrix {
    return new TravelTimeMatrix({
      ...props,
      entries: [...props.entries],
    });
  }

  isFresh(at: Date = new Date()): boolean {
    return at.getTime() < this.props.expiresAt.getTime();
  }

  getLeg(originId: string, destinationId: string): TravelTimeMatrixEntry | undefined {
    return this.lookupMap.get(`${originId}::${destinationId}`);
  }

  get id(): string {
    return this.props.id;
  }
  get tenantId(): string {
    return this.props.tenantId;
  }
  get originDestHash(): string {
    return this.props.originDestHash;
  }
  get provider(): string {
    return this.props.provider;
  }
  get trafficContext(): string {
    return this.props.trafficContext;
  }
  get pointCount(): number {
    return this.props.pointCount;
  }
  get entries(): TravelTimeMatrixEntry[] {
    return [...this.props.entries];
  }
  get generatedAt(): Date {
    return this.props.generatedAt;
  }
  get expiresAt(): Date {
    return this.props.expiresAt;
  }
  get createdAt(): Date {
    return this.props.createdAt;
  }
}
