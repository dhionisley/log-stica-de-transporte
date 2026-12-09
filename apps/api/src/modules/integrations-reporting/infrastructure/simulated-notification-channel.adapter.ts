import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type {
  INotificationChannelPort,
  NotificationChannel,
  NotificationDispatchInput,
  NotificationDispatchResult,
} from '../domain/notification-channel.port';

export interface SimulatedNotificationLogEntry {
  providerMessageId: string;
  sentAt: string;
  input: NotificationDispatchInput;
}

@Injectable()
export class SimulatedNotificationChannelAdapter implements INotificationChannelPort {
  readonly providerName = 'SIMULATED_MULTICHANNEL';
  private readonly history: SimulatedNotificationLogEntry[] = [];
  private readonly failingChannels = new Set<NotificationChannel>();

  setChannelFailure(channel: NotificationChannel, shouldFail: boolean): void {
    if (shouldFail) {
      this.failingChannels.add(channel);
    } else {
      this.failingChannels.delete(channel);
    }
  }

  getHistory(tenantId?: string): SimulatedNotificationLogEntry[] {
    if (!tenantId) {
      return [...this.history];
    }
    return this.history.filter((item) => item.input.tenantId === tenantId);
  }

  clearHistory(): void {
    this.history.length = 0;
  }

  async send(input: NotificationDispatchInput): Promise<NotificationDispatchResult> {
    if (this.failingChannels.has(input.channel)) {
      return {
        channel: input.channel,
        delivered: false,
        httpStatus: 503,
        errorMessage: `Simulated transient failure on channel ${input.channel}`,
      };
    }

    const providerMessageId = `sim-${input.channel.toLowerCase()}-${randomUUID()}`;
    this.history.push({
      providerMessageId,
      sentAt: new Date().toISOString(),
      input,
    });

    return {
      channel: input.channel,
      delivered: true,
      providerMessageId,
      httpStatus: 202,
    };
  }
}
