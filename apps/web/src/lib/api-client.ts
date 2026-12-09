import { getSession, type OperatorSession } from './session';

export const API_BASE_URL = (
  process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3000/internal/api/v1'
).replace(/\/+$/, '');

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

function generateRequestId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `req-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit & { sessionOverride?: Partial<OperatorSession>; skipTenantHeader?: boolean } = {},
): Promise<T> {
  const { sessionOverride, skipTenantHeader, headers: inputHeaders, ...fetchOptions } = options;
  const current = getSession();
  const tenantId = sessionOverride?.tenantId ?? current?.tenantId;
  const accessToken = sessionOverride?.accessToken ?? current?.accessToken;
  const actorId = sessionOverride?.actorId ?? current?.actorId;

  const headers = new Headers(inputHeaders);
  if (!headers.has('content-type') && fetchOptions.body !== undefined) {
    headers.set('content-type', 'application/json');
  }
  headers.set('x-request-id', generateRequestId());

  if (!skipTenantHeader && tenantId) {
    headers.set('x-tenant-id', tenantId);
  }
  if (actorId) {
    headers.set('x-actor-id', actorId);
  }
  if (accessToken) {
    headers.set('authorization', `Bearer ${accessToken}`);
  }

  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const response = await fetch(`${API_BASE_URL}${normalizedPath}`, {
    ...fetchOptions,
    headers,
    cache: 'no-store',
  });

  const text = await response.text();
  let parsed: unknown = undefined;
  if (text.length > 0) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = text;
    }
  }

  if (!response.ok) {
    const message =
      typeof parsed === 'object' && parsed !== null && 'message' in parsed
        ? String((parsed as { message: unknown }).message)
        : `HTTP ${response.status}`;
    throw new ApiError(response.status, message, parsed);
  }

  return parsed as T;
}

export interface PilotSliSnapshot {
  windowMinutes?: number;
  totalRequests?: number;
  errorCount?: number;
  errorRate?: number;
  p95LatencyMs?: number;
  sosCount?: number;
  sosP95LatencyMs?: number;
  generatedAt?: string;
}

export interface RealtimeStreamEvent {
  event_id?: string;
  type?: string;
  resource_type?: string;
  resource_id?: string;
  occurred_at?: string;
  data?: Record<string, unknown>;
}

/**
 * Conecta ao endpoint SSE autorizado (`/operations/realtime/stream`) usando o tenant ativo.
 */
export function subscribeOperationsRealtime(
  params: {
    tenantId: string;
    channel?: string;
    actorRole?: 'ADMIN' | 'OPERATOR' | 'DRIVER' | 'PASSENGER';
    actorSubjectId?: string;
  },
  onEvent: (event: RealtimeStreamEvent) => void,
  onStatusChange?: (status: 'connecting' | 'connected' | 'error') => void,
): () => void {
  if (typeof window === 'undefined' || typeof EventSource === 'undefined') {
    return () => undefined;
  }

  const channel = params.channel ?? `tenant:${params.tenantId}:operations.overview`;
  const url = new URL(`${API_BASE_URL}/operations/realtime/stream`);
  url.searchParams.set('tenantId', params.tenantId);
  url.searchParams.set('channel', channel);
  url.searchParams.set('actorRole', params.actorRole ?? 'OPERATOR');
  url.searchParams.set('actorSubjectId', params.actorSubjectId ?? 'web-cco');

  onStatusChange?.('connecting');
  const source = new EventSource(url.toString());

  source.onopen = () => {
    onStatusChange?.('connected');
  };

  source.onmessage = (evt) => {
    try {
      const payload = JSON.parse(evt.data) as RealtimeStreamEvent;
      onEvent(payload);
    } catch {
      onEvent({ type: 'raw.message', data: { raw: evt.data } });
    }
  };

  source.onerror = () => {
    onStatusChange?.('error');
  };

  return () => {
    source.close();
  };
}
