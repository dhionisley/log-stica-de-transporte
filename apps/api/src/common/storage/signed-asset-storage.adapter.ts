import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type {
  IAssetStoragePort,
  PresignedDownloadUrl,
  PutAssetObjectInput,
  RetrievedAssetObject,
  StoredAssetDescriptor,
} from './asset-storage.port';

interface StoredObjectEntry {
  contentType: string;
  content: Buffer;
  sha256: string;
}

/**
 * Adaptador S3-compatible com assinatura HMAC-SHA256 de URLs temporárias de download
 * escopadas por `(tenantId, objectKey, expiresAtEpoch)`.
 */
@Injectable()
export class SignedAssetStorageAdapter implements IAssetStoragePort {
  readonly storageProvider: string;
  private readonly bucket: string;
  private readonly baseDownloadUrl: string;
  private readonly signingKey: string;
  private readonly objects = new Map<string, StoredObjectEntry>();

  constructor(options?: {
    storageProvider?: string;
    bucket?: string;
    baseDownloadUrl?: string;
    signingKey?: string;
  }) {
    this.storageProvider =
      options?.storageProvider ?? process.env.ASSET_STORAGE_PROVIDER ?? 'S3_COMPATIBLE';
    this.bucket =
      options?.bucket ?? process.env.ASSET_STORAGE_BUCKET ?? 'transport-platform-assets';
    this.baseDownloadUrl = (
      options?.baseDownloadUrl ??
      process.env.ASSET_DOWNLOAD_BASE_URL ??
      'http://localhost:3000/internal/api/v1/assets/download'
    ).replace(/\/+$/, '');
    this.signingKey =
      options?.signingKey ??
      process.env.ASSET_SIGNING_KEY ??
      'dev-asset-presign-hmac-key-v1';
  }

  async putObject(input: PutAssetObjectInput): Promise<StoredAssetDescriptor> {
    const safeExt = input.fileName.replace(/[^a-zA-Z0-9._-]/g, '_').slice(-64);
    const objectKey = `${input.tenantId}/${input.classification.toLowerCase()}/${randomUUID()}-${safeExt}`;
    const sha256 = createHash('sha256').update(input.content).digest('hex');

    this.objects.set(objectKey, {
      contentType: input.contentType,
      content: Buffer.from(input.content),
      sha256,
    });

    return {
      storageProvider: this.storageProvider,
      bucket: this.bucket,
      objectKey,
      contentType: input.contentType,
      sizeBytes: input.content.byteLength,
      sha256,
    };
  }

  async getObject(objectKey: string): Promise<RetrievedAssetObject | null> {
    const entry = this.objects.get(objectKey);
    if (!entry) {
      return null;
    }
    return {
      objectKey,
      contentType: entry.contentType,
      content: Buffer.from(entry.content),
      sha256: entry.sha256,
    };
  }

  createPresignedDownloadUrl(input: {
    tenantId: string;
    objectKey: string;
    ttlSeconds?: number;
    now?: Date;
  }): PresignedDownloadUrl {
    const now = input.now ?? new Date();
    const ttlSeconds = Math.min(Math.max(input.ttlSeconds ?? 300, 30), 3600);
    const expiresEpoch = Math.floor(now.getTime() / 1000) + ttlSeconds;
    const payload = `${input.tenantId}:${input.objectKey}:${expiresEpoch}`;
    const mac = createHmac('sha256', this.signingKey).update(payload).digest('hex');
    const token = `${expiresEpoch}.${mac}`;

    return {
      url: `${this.baseDownloadUrl}?key=${encodeURIComponent(input.objectKey)}&token=${encodeURIComponent(token)}`,
      token,
      expiresAt: new Date(expiresEpoch * 1000).toISOString(),
    };
  }

  verifyDownloadToken(input: {
    tenantId: string;
    objectKey: string;
    token: string;
    now?: Date;
  }): boolean {
    const parts = input.token.split('.');
    if (parts.length !== 2) return false;
    const [expStr, providedMac] = parts;
    const expiresEpoch = Number.parseInt(expStr, 10);
    if (!Number.isFinite(expiresEpoch)) return false;

    const nowEpoch = Math.floor((input.now ?? new Date()).getTime() / 1000);
    if (nowEpoch > expiresEpoch) {
      return false;
    }

    // Valida também que a chave pertence ao prefixo do tenant
    if (!input.objectKey.startsWith(`${input.tenantId}/`)) {
      return false;
    }

    const expectedMac = createHmac('sha256', this.signingKey)
      .update(`${input.tenantId}:${input.objectKey}:${expiresEpoch}`)
      .digest('hex');

    if (providedMac.length !== expectedMac.length) return false;
    try {
      return timingSafeEqual(Buffer.from(providedMac, 'utf8'), Buffer.from(expectedMac, 'utf8'));
    } catch {
      return false;
    }
  }
}
