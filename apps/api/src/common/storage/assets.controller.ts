import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Inject,
  NotFoundException,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import { z } from 'zod';
import {
  ALLOWED_ASSET_CONTENT_TYPES,
  ASSET_STORAGE_PORT_TOKEN,
  type IAssetStoragePort,
  MAX_ASSET_SIZE_BYTES,
} from './asset-storage.port';

export interface HttpDownloadResponse {
  setHeader(name: string, value: string): unknown;
  status(code: number): HttpDownloadResponse;
  send(body: Buffer): unknown;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const uploadAssetSchema = z.object({
  classification: z.enum([
    'INSPECTION_EVIDENCE',
    'OCCURRENCE_EVIDENCE',
    'HANDOVER_PHOTO',
    'DRIVER_DOCUMENT',
    'VEHICLE_DOCUMENT',
    'REPORT_EXPORT',
  ]),
  fileName: z.string().trim().min(1).max(160),
  contentType: z.enum(ALLOWED_ASSET_CONTENT_TYPES),
  contentBase64: z.string().min(1),
  ttlSeconds: z.coerce.number().int().min(30).max(3600).default(300),
});

const presignDownloadSchema = z.object({
  objectKey: z.string().trim().min(3).max(512),
  ttlSeconds: z.coerce.number().int().min(30).max(3600).default(300),
});

/**
 * Endpoints para upload seguro de evidências/documentos e emissão/consumo de URLs
 * assinadas com HMAC-SHA256 escopadas por tenant.
 */
@Controller('assets')
export class AssetsController {
  constructor(
    @Inject(ASSET_STORAGE_PORT_TOKEN)
    private readonly storage: IAssetStoragePort,
  ) {}

  private extractTenantId(tenantIdHeader?: string): string {
    if (!tenantIdHeader || !UUID_REGEX.test(tenantIdHeader)) {
      throw new BadRequestException('Valid x-tenant-id header is required');
    }
    return tenantIdHeader;
  }

  @Post('upload')
  @HttpCode(HttpStatus.CREATED)
  async uploadAsset(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Body() body: unknown,
  ) {
    const tenantId = this.extractTenantId(tenantIdHeader);
    const parsed = uploadAssetSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException({
        message: 'Invalid asset upload payload',
        errors: parsed.error.flatten(),
      });
    }

    const content = Buffer.from(parsed.data.contentBase64, 'base64');
    if (content.byteLength === 0) {
      throw new BadRequestException('Asset content must not be empty');
    }
    if (content.byteLength > MAX_ASSET_SIZE_BYTES) {
      throw new BadRequestException(
        `Asset exceeds maximum allowed size of ${MAX_ASSET_SIZE_BYTES} bytes`,
      );
    }

    const descriptor = await this.storage.putObject({
      tenantId,
      classification: parsed.data.classification,
      fileName: parsed.data.fileName,
      contentType: parsed.data.contentType,
      content,
    });

    const presignedDownload = this.storage.createPresignedDownloadUrl({
      tenantId,
      objectKey: descriptor.objectKey,
      ttlSeconds: parsed.data.ttlSeconds,
    });

    return {
      descriptor,
      presignedDownload,
    };
  }

  @Post('presign-download')
  @HttpCode(HttpStatus.OK)
  presignDownload(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Body() body: unknown,
  ) {
    const tenantId = this.extractTenantId(tenantIdHeader);
    const parsed = presignDownloadSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException({
        message: 'Invalid presign download payload',
        errors: parsed.error.flatten(),
      });
    }

    // Bloqueia emissão de URL assinada para chaves de outro tenant
    if (!parsed.data.objectKey.startsWith(`${tenantId}/`)) {
      throw new ForbiddenException('Asset objectKey does not belong to the requesting tenant');
    }

    return this.storage.createPresignedDownloadUrl({
      tenantId,
      objectKey: parsed.data.objectKey,
      ttlSeconds: parsed.data.ttlSeconds,
    });
  }

  @Get('download')
  async downloadSignedAsset(
    @Query('key') objectKey: string | undefined,
    @Query('token') token: string | undefined,
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Res() res: HttpDownloadResponse,
  ) {
    if (!objectKey || !token) {
      throw new BadRequestException('Both key and token query parameters are required');
    }

    const prefixTenantId = objectKey.split('/')[0] ?? '';
    if (!UUID_REGEX.test(prefixTenantId)) {
      throw new ForbiddenException('Invalid asset key scope');
    }

    if (tenantIdHeader && tenantIdHeader !== prefixTenantId) {
      throw new ForbiddenException('Tenant header mismatch for signed asset download');
    }

    const isValid = this.storage.verifyDownloadToken({
      tenantId: prefixTenantId,
      objectKey,
      token,
    });
    if (!isValid) {
      throw new ForbiddenException('Invalid or expired signed asset download token');
    }

    const stored = await this.storage.getObject(objectKey);
    if (!stored) {
      throw new NotFoundException('Signed asset object not found');
    }

    res.setHeader('Content-Type', stored.contentType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Asset-Sha256', stored.sha256);
    res.status(HttpStatus.OK).send(stored.content);
  }
}
