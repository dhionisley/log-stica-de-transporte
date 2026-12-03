import { randomUUID } from 'node:crypto';
import {
  type ParsedRealtimeChannel,
  type RealtimeEventEnvelope,
  OperationsCenterDomainError,
} from './operations-center.types';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function parseRealtimeChannel(channel: string): ParsedRealtimeChannel {
  const trimmed = channel.trim();
  if (trimmed === 'operations.overview') {
    return { raw: trimmed, kind: 'OPERATIONS_OVERVIEW' };
  }
  if (trimmed === 'user.self') {
    return { raw: trimmed, kind: 'USER_SELF' };
  }

  const parts = trimmed.split('.');
  if (parts.length === 2 && UUID_PATTERN.test(parts[1])) {
    const [prefix, id] = parts;
    if (prefix === 'trip') {
      return { raw: trimmed, kind: 'TRIP', resourceId: id };
    }
    if (prefix === 'vehicle') {
      return { raw: trimmed, kind: 'VEHICLE', resourceId: id };
    }
    if (prefix === 'emergency') {
      return { raw: trimmed, kind: 'EMERGENCY', resourceId: id };
    }
  }

  throw new OperationsCenterDomainError(
    `Invalid realtime channel syntax: "${channel}"`,
    'INVALID_REALTIME_CHANNEL',
  );
}

export function buildRealtimeEnvelope<T extends Record<string, unknown>>(input: {
  type: string;
  resourceType: string;
  resourceId: string;
  resourceVersion: number;
  data: T;
  now?: Date;
}): RealtimeEventEnvelope<T> {
  return {
    type: input.type,
    event_id: randomUUID(),
    occurred_at: (input.now ?? new Date()).toISOString(),
    resource: {
      type: input.resourceType,
      id: input.resourceId,
      version: input.resourceVersion,
    },
    data: input.data,
  };
}
