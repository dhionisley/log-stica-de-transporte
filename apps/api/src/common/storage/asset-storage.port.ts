export type AssetClassification =
  | 'INSPECTION_EVIDENCE'
  | 'OCCURRENCE_EVIDENCE'
  | 'HANDOVER_PHOTO'
  | 'DRIVER_DOCUMENT'
  | 'VEHICLE_DOCUMENT'
  | 'REPORT_EXPORT';

export const ALLOWED_ASSET_CONTENT_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
  'text/csv',
  'application/json',
] as const;

export const MAX_ASSET_SIZE_BYTES = 10 * 1024 * 1024; // 10 MiB

export interface PutAssetObjectInput {
  tenantId: string;
  classification: AssetClassification;
  fileName: string;
  contentType: string;
  content: Buffer;
}

export interface StoredAssetDescriptor {
  storageProvider: string;
  bucket: string;
  objectKey: string;
  contentType: string;
  sizeBytes: number;
  sha256: string;
}

export interface RetrievedAssetObject {
  objectKey: string;
  contentType: string;
  content: Buffer;
  sha256: string;
}

export interface PresignedDownloadUrl {
  url: string;
  token: string;
  expiresAt: string;
}

/**
 * Seção 41 do Data Model: abstração de Object Storage S3-compatible.
 * Nunca expõe `objectKey` como autorização; downloads exigem URL/token assinado após autorização server-side.
 */
export interface IAssetStoragePort {
  readonly storageProvider: string;
  putObject(input: PutAssetObjectInput): Promise<StoredAssetDescriptor>;
  getObject(objectKey: string): Promise<RetrievedAssetObject | null>;
  createPresignedDownloadUrl(input: {
    tenantId: string;
    objectKey: string;
    ttlSeconds?: number;
    now?: Date;
  }): PresignedDownloadUrl;
  verifyDownloadToken(input: {
    tenantId: string;
    objectKey: string;
    token: string;
    now?: Date;
  }): boolean;
}

export const ASSET_STORAGE_PORT_TOKEN = Symbol('IAssetStoragePort');
