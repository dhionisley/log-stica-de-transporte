import { Injectable } from '@nestjs/common';
import { Observable, Subject, filter, map, merge, of } from 'rxjs';
import type { MessageEvent } from '@nestjs/common';
import type { RealtimeEventEnvelope } from '../domain/operations-center.types';

export interface ScopedRealtimeMessage {
  scopedTopic: string;
  envelope: RealtimeEventEnvelope;
}

/**
 * Event bus em tempo real particionado estritamente por `scopedTopic` (`tenant:<tenantId>:<channel>`).
 * Alimentado pelo OutboxPublisherWorker e consumido pelo endpoint SSE autorizado.
 */
@Injectable()
export class RealtimeEventBusService {
  private readonly subject = new Subject<ScopedRealtimeMessage>();

  publish(scopedTopic: string, envelope: RealtimeEventEnvelope): void {
    this.subject.next({ scopedTopic, envelope });
  }

  subscribeToScopedTopic(scopedTopic: string): Observable<MessageEvent> {
    const connectedEvent: MessageEvent = {
      type: 'connected',
      data: {
        scopedTopic,
        connectedAt: new Date().toISOString(),
      },
    };

    const liveStream$ = this.subject.asObservable().pipe(
      filter((msg) => msg.scopedTopic === scopedTopic),
      map(
        (msg): MessageEvent => ({
          id: msg.envelope.event_id,
          type: msg.envelope.type,
          data: msg.envelope,
        }),
      ),
    );

    return merge(of(connectedEvent), liveStream$);
  }
}
