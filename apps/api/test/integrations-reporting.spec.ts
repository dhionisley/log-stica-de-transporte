import {
  buildCsvDocument,
  computeWebhookRetryNextAttempt,
  escapeCsvCell,
  generateScopedApiKey,
  signOutboundWebhook,
  verifyApiKeyHash,
  verifyOutboundWebhookSignature,
} from '../src/modules/integrations-reporting/domain/integrations-reporting.utils';

describe('Analytics, Scoped Exports, Public API v1 & Outbound Webhooks Domain (M13)', () => {
  it('prevents CSV formula injection and computes deterministic SHA-256 checksum', () => {
    expect(escapeCsvCell('=CMD|"/C calc"!A0')).toBe(`"'=CMD|""/C calc""!A0"`);
    expect(escapeCsvCell('+SUM(A1:A2)')).toBe("'+SUM(A1:A2)");

    const doc = buildCsvDocument(
      ['id', 'note'],
      [
        { id: '1', note: 'Normal' },
        { id: '2', note: '=HYPERLINK("http://evil")' },
      ],
    );
    expect(doc.csv).toContain(`"'=HYPERLINK(""http://evil"")"`);
    expect(doc.sha256).toHaveLength(64);
  });

  it('generates and verifies SHA-256 hashed scoped API keys without storing plaintext', () => {
    const key = generateScopedApiKey();
    expect(key.plainKey.startsWith(key.keyPrefix)).toBe(true);
    expect(key.keyHash).toHaveLength(64);
    expect(verifyApiKeyHash(key.plainKey, key.keyHash)).toBe(true);
    expect(verifyApiKeyHash(`${key.plainKey}x`, key.keyHash)).toBe(false);
  });

  it('signs outbound webhooks with HMAC-SHA256 and computes exponential retry backoff', () => {
    const signingKey = 'test-hmac-signing-key-unit-m13';
    const ts = '2026-12-08T12:00:00.000Z';
    const raw = JSON.stringify({ eventId: 'evt-1', data: { ok: true } });
    const sig = signOutboundWebhook(signingKey, ts, raw);

    expect(verifyOutboundWebhookSignature(signingKey, sig, raw)).toBe(true);
    expect(verifyOutboundWebhookSignature('wrong-key', sig, raw)).toBe(false);

    const now = new Date(ts);
    const retry1 = computeWebhookRetryNextAttempt(1, now);
    const retry2 = computeWebhookRetryNextAttempt(2, now);
    const retry3 = computeWebhookRetryNextAttempt(3, now);
    expect(retry1.getTime() - now.getTime()).toBe(30_000);
    expect(retry2.getTime() - now.getTime()).toBe(60_000);
    expect(retry3.getTime() - now.getTime()).toBe(120_000);
  });
});
