import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * Escapa uma célula CSV prevenindo CSV Formula Injection (=, +, -, @) e escapando aspas/quebras.
 */
export function escapeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  let str = String(value);
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildCsvDocument(
  headers: string[],
  rows: Array<Record<string, unknown>>,
): { csv: string; sha256: string } {
  const lines = [headers.map((h) => escapeCsvCell(h)).join(',')];
  for (const row of rows) {
    lines.push(headers.map((h) => escapeCsvCell(row[h])).join(','));
  }
  const csv = lines.join('\n');
  const sha256 = createHash('sha256').update(csv, 'utf8').digest('hex');
  return { csv, sha256 };
}

export function generateScopedApiKey(): {
  plainKey: string;
  keyPrefix: string;
  keyHash: string;
} {
  const prefix = randomBytes(4).toString('hex');
  const secret = randomBytes(24).toString('hex');
  const plainKey = `tp_live_${prefix}_${secret}`;
  const keyHash = hashApiKey(plainKey);
  return { plainKey, keyPrefix: `tp_live_${prefix}`, keyHash };
}

export function hashApiKey(plainKey: string): string {
  return createHash('sha256').update(plainKey, 'utf8').digest('hex');
}

export function verifyApiKeyHash(plainKey: string, storedHash: string): boolean {
  const computed = hashApiKey(plainKey);
  if (computed.length !== storedHash.length) return false;
  return timingSafeEqual(Buffer.from(computed, 'utf8'), Buffer.from(storedHash, 'utf8'));
}

export function signOutboundWebhook(
  secret: string,
  timestampIso: string,
  rawPayload: string,
): string {
  const mac = createHmac('sha256', secret)
    .update(`${timestampIso}.${rawPayload}`)
    .digest('hex');
  return `t=${timestampIso},v1=${mac}`;
}

export function verifyOutboundWebhookSignature(
  secret: string,
  signatureHeader: string,
  rawPayload: string,
): boolean {
  const match = /^t=([^,]+),v1=([0-9a-f]{64})$/i.exec(signatureHeader.trim());
  if (!match) return false;
  const [, ts, sig] = match;
  const expected = createHmac('sha256', secret)
    .update(`${ts}.${rawPayload}`)
    .digest('hex');
  try {
    return timingSafeEqual(Buffer.from(sig, 'utf8'), Buffer.from(expected, 'utf8'));
  } catch {
    return false;
  }
}

/**
 * Calcula backoff exponencial para retry de entrega de webhook (30s * 2^(attempt-1), máx 1h).
 */
export function computeWebhookRetryNextAttempt(attemptCount: number, now: Date): Date {
  const baseSeconds = 30;
  const delaySeconds = Math.min(3600, baseSeconds * Math.pow(2, Math.max(0, attemptCount - 1)));
  return new Date(now.getTime() + delaySeconds * 1000);
}
