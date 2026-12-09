import {
  BadRequestException,
  Controller,
  ForbiddenException,
  Headers,
  Query,
  Sse,
  type MessageEvent,
} from '@nestjs/common';
import type { Observable } from 'rxjs';
import { z } from 'zod';
import { RealtimeGatewayService } from '../application/realtime-gateway.service';
import { RealtimeEventBusService } from '../application/realtime-event-bus.service';
import { OperationsCenterDomainError } from '../domain/operations-center.types';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const streamQuerySchema = z.object({
  channel: z.string().trim().min(1).max(160),
  actorRole: z.enum(['ADMIN', 'OPERATOR', 'DRIVER', 'PASSENGER']).default('OPERATOR'),
  actorSubjectId: z.string().trim().min(1).max(160).default('operator'),
  tenantId: z.string().uuid().optional(),
});

/**
 * Stream SSE ao vivo para Central de Operações (CCO) e aplicativos mobile.
 * Toda conexão passa pelo autorizador server-side `RealtimeGatewayService.authorizeSubscription`
 * antes de receber qualquer evento do `RealtimeEventBusService`.
 */
@Controller('operations/realtime')
export class RealtimeStreamController {
  constructor(
    private readonly gatewayService: RealtimeGatewayService,
    private readonly eventBus: RealtimeEventBusService,
  ) {}

  @Sse('stream')
  async stream(
    @Headers('x-tenant-id') tenantIdHeader: string | undefined,
    @Query() query: Record<string, unknown>,
  ): Promise<Observable<MessageEvent>> {
    const parsed = streamQuerySchema.safeParse(query);
    if (!parsed.success) {
      throw new BadRequestException({
        message: 'Invalid realtime stream parameters',
        errors: parsed.error.flatten(),
      });
    }

    const tenantId = tenantIdHeader ?? parsed.data.tenantId;
    if (!tenantId || !UUID_REGEX.test(tenantId)) {
      throw new BadRequestException('Valid x-tenant-id header or tenantId query param is required');
    }

    try {
      const descriptor = await this.gatewayService.authorizeSubscription(tenantId, {
        channel: parsed.data.channel,
        actorRole: parsed.data.actorRole,
        actorSubjectId: parsed.data.actorSubjectId,
      });

      return this.eventBus.subscribeToScopedTopic(descriptor.scopedTopic);
    } catch (err) {
      if (err instanceof OperationsCenterDomainError) {
        if (err.code === 'REALTIME_SUBSCRIPTION_DENIED') {
          throw new ForbiddenException({ code: err.code, message: err.message });
        }
        throw new BadRequestException({ code: err.code, message: err.message });
      }
      throw err;
    }
  }
}
