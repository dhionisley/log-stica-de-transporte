export const CURSOR_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000; // 7 dias

export interface ParsedSyncCursor {
  valid: boolean;
  expired: boolean;
  since?: Date;
}

export function encodeSyncCursor(timestamp: Date): string {
  const raw = `v1:${timestamp.toISOString()}`;
  return Buffer.from(raw, 'utf8').toString('base64url');
}

export function parseSyncCursor(cursor?: string, now: Date = new Date()): ParsedSyncCursor {
  if (!cursor) {
    return { valid: true, expired: false, since: undefined };
  }

  try {
    const decoded = Buffer.from(cursor, 'base64url').toString('utf8');
    if (!decoded.startsWith('v1:')) {
      return { valid: false, expired: false };
    }
    const iso = decoded.slice(3);
    const parsed = new Date(iso);
    if (Number.isNaN(parsed.getTime())) {
      return { valid: false, expired: false };
    }
    const ageMs = now.getTime() - parsed.getTime();
    if (ageMs > CURSOR_MAX_AGE_MS) {
      return { valid: true, expired: true, since: parsed };
    }
    return { valid: true, expired: false, since: parsed };
  } catch {
    return { valid: false, expired: false };
  }
}
