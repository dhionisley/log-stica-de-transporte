export type NotificationChannel = 'PUSH' | 'EMAIL' | 'WHATSAPP' | 'SMS' | 'IN_APP';

export type NotificationPriority = 'LOW' | 'NORMAL' | 'HIGH' | 'CRITICAL';

export type NotificationTemplateKey =
  | 'EMERGENCY_SOS_TRIGGERED'
  | 'BOARDING_CONFIRMED'
  | 'BOARDING_NO_SHOW'
  | 'TRIP_DISPATCHED'
  | 'INVOICE_ISSUED'
  | 'DRIVER_DOCUMENT_EXPIRING'
  | 'VEHICLE_DOCUMENT_EXPIRING'
  | 'CONTINGENCY_RESCUE_ASSIGNED'
  | 'GENERIC_OPERATIONAL_ALERT';

export interface RenderedNotification {
  templateKey: NotificationTemplateKey;
  priority: NotificationPriority;
  title: string;
  body: string;
  channels: NotificationChannel[];
  metadata: Record<string, unknown>;
}

export interface NotificationDispatchInput {
  intentId: string;
  tenantId: string;
  channel: NotificationChannel;
  priority: NotificationPriority;
  templateKey: NotificationTemplateKey;
  title: string;
  body: string;
  recipientIds: string[];
  metadata: Record<string, unknown>;
}

export interface NotificationDispatchResult {
  channel: NotificationChannel;
  delivered: boolean;
  providerMessageId?: string;
  httpStatus?: number;
  errorMessage?: string;
}

export interface INotificationChannelPort {
  readonly providerName: string;
  send(input: NotificationDispatchInput): Promise<NotificationDispatchResult>;
}

export const NOTIFICATION_CHANNEL_PORT_TOKEN = Symbol('INotificationChannelPort');

export function resolveDefaultChannels(priority: NotificationPriority): NotificationChannel[] {
  switch (priority) {
    case 'CRITICAL':
      return ['PUSH', 'WHATSAPP', 'IN_APP'];
    case 'HIGH':
      return ['PUSH', 'IN_APP'];
    case 'NORMAL':
      return ['IN_APP', 'EMAIL'];
    case 'LOW':
      return ['IN_APP'];
  }
}

function readString(payload: Record<string, unknown>, key: string, fallback: string): string {
  const val = payload[key];
  if (typeof val === 'string' && val.trim().length > 0) {
    return val.trim();
  }
  if (typeof val === 'number') {
    return String(val);
  }
  return fallback;
}

export function renderNotificationTemplate(
  templateKey: NotificationTemplateKey,
  priority: NotificationPriority,
  payload: Record<string, unknown>,
  explicitChannels?: NotificationChannel[],
): RenderedNotification {
  const channels =
    explicitChannels && explicitChannels.length > 0
      ? [...new Set(explicitChannels)]
      : resolveDefaultChannels(priority);

  switch (templateKey) {
    case 'EMERGENCY_SOS_TRIGGERED': {
      const emergencyId = readString(payload, 'emergencyId', 'N/A');
      const severity = readString(payload, 'severity', 'CRITICAL');
      return {
        templateKey,
        priority: 'CRITICAL',
        title: `ALERTA SOS (${severity})`,
        body: `Emergência ${emergencyId} acionada. Central operacional deve reconhecer imediatamente.`,
        channels,
        metadata: payload,
      };
    }
    case 'BOARDING_CONFIRMED': {
      const tripId = readString(payload, 'tripId', 'viagem');
      return {
        templateKey,
        priority,
        title: 'Embarque confirmado',
        body: `Embarque registrado na viagem ${tripId}.`,
        channels,
        metadata: payload,
      };
    }
    case 'BOARDING_NO_SHOW': {
      const tripId = readString(payload, 'tripId', 'viagem');
      return {
        templateKey,
        priority,
        title: 'Ausência registrada (No-Show)',
        body: `Passageiro marcado como ausente após espera regulamentar na viagem ${tripId}.`,
        channels,
        metadata: payload,
      };
    }
    case 'TRIP_DISPATCHED': {
      const tripCode = readString(payload, 'tripCode', readString(payload, 'tripId', 'viagem'));
      return {
        templateKey,
        priority,
        title: 'Viagem iniciada',
        body: `A viagem ${tripCode} foi despachada e está em deslocamento.`,
        channels,
        metadata: payload,
      };
    }
    case 'INVOICE_ISSUED': {
      const invoiceNumber = readString(payload, 'invoiceNumber', readString(payload, 'invoiceId', 'fatura'));
      const totalAmount = readString(payload, 'totalAmount', '0.00');
      const currency = readString(payload, 'currencyCode', 'BRL');
      return {
        templateKey,
        priority,
        title: `Fatura emitida: ${invoiceNumber}`,
        body: `Fatura ${invoiceNumber} emitida no valor de ${currency} ${totalAmount}.`,
        channels,
        metadata: payload,
      };
    }
    case 'DRIVER_DOCUMENT_EXPIRING': {
      const docType = readString(payload, 'documentType', 'CNH/Documento');
      return {
        templateKey,
        priority,
        title: 'Documento de motorista próximo do vencimento',
        body: `O documento ${docType} requer renovação para manter a elegibilidade operacional.`,
        channels,
        metadata: payload,
      };
    }
    case 'VEHICLE_DOCUMENT_EXPIRING': {
      const plate = readString(payload, 'plate', 'veículo');
      const docType = readString(payload, 'documentType', 'documento');
      return {
        templateKey,
        priority,
        title: `Pendência documental no veículo ${plate}`,
        body: `Documento ${docType} do veículo ${plate} próximo do vencimento ou vencido.`,
        channels,
        metadata: payload,
      };
    }
    case 'CONTINGENCY_RESCUE_ASSIGNED': {
      const tripId = readString(payload, 'tripId', 'viagem');
      return {
        templateKey,
        priority: 'HIGH',
        title: 'Resgate de contingência acionado',
        body: `Veículo reserva designado para continuidade operacional da viagem ${tripId}.`,
        channels,
        metadata: payload,
      };
    }
    default: {
      const summary = readString(payload, 'message', 'Atualização operacional registrada na plataforma.');
      return {
        templateKey: 'GENERIC_OPERATIONAL_ALERT',
        priority,
        title: 'Notificação operacional',
        body: summary,
        channels,
        metadata: payload,
      };
    }
  }
}

export interface MappedDomainNotification {
  templateKey: NotificationTemplateKey;
  priority: NotificationPriority;
  recipientIds: string[];
}

/**
 * Mapeia eventos de domínio relevantes publicados no Transactional Outbox
 * para intenções de notificação estruturadas. Retorna `null` para eventos
 * silenciosos que não exigem disparo ativo ao usuário.
 */
export function mapOutboxEventToNotificationIntent(
  eventType: string,
  payload: Record<string, unknown>,
): MappedDomainNotification | null {
  const normalized = eventType.trim().toLowerCase();
  const recipientIds: string[] = [];

  for (const field of ['driverId', 'passengerId', 'employeeId', 'userId', 'actorId']) {
    const candidate = payload[field];
    if (typeof candidate === 'string' && candidate.trim().length > 0) {
      recipientIds.push(candidate.trim());
    }
  }

  if (normalized.includes('emergency') && (normalized.includes('trigger') || normalized.includes('sos'))) {
    return { templateKey: 'EMERGENCY_SOS_TRIGGERED', priority: 'CRITICAL', recipientIds };
  }
  if (normalized.includes('contingency') && (normalized.includes('execut') || normalized.includes('rescue'))) {
    return { templateKey: 'CONTINGENCY_RESCUE_ASSIGNED', priority: 'HIGH', recipientIds };
  }
  if (normalized.includes('boarding') && normalized.includes('confirm')) {
    return { templateKey: 'BOARDING_CONFIRMED', priority: 'NORMAL', recipientIds };
  }
  if (normalized.includes('no_show') || normalized.includes('noshow')) {
    return { templateKey: 'BOARDING_NO_SHOW', priority: 'HIGH', recipientIds };
  }
  if (normalized.includes('trip') && normalized.includes('dispatch')) {
    return { templateKey: 'TRIP_DISPATCHED', priority: 'NORMAL', recipientIds };
  }
  if (normalized.includes('invoice') && normalized.includes('issu')) {
    return { templateKey: 'INVOICE_ISSUED', priority: 'NORMAL', recipientIds };
  }
  if (normalized.includes('vehicle') && normalized.includes('document') && normalized.includes('expir')) {
    return { templateKey: 'VEHICLE_DOCUMENT_EXPIRING', priority: 'HIGH', recipientIds };
  }
  if (normalized.includes('driver') && normalized.includes('document') && normalized.includes('expir')) {
    return { templateKey: 'DRIVER_DOCUMENT_EXPIRING', priority: 'HIGH', recipientIds };
  }

  return null;
}
