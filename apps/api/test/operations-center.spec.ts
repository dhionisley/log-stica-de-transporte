import { randomUUID } from 'node:crypto';
import { OperationalAlert } from '../src/modules/operations-center/domain/operational-alert.entity';
import {
  buildRealtimeEnvelope,
  parseRealtimeChannel,
} from '../src/modules/operations-center/domain/realtime-channel';
import { OperationsCenterDomainError } from '../src/modules/operations-center/domain/operations-center.types';

describe('Operations Center & Realtime Channel Domain', () => {
  it('enforces OPEN -> ACKNOWLEDGED -> RESOLVED alert lifecycle', () => {
    const alert = OperationalAlert.open({
      tenantId: 't1',
      alertType: 'SIGNAL_LOST',
      severity: 'HIGH',
      evidence: { silenceSeconds: 180 },
    });

    expect(alert.status).toBe('OPEN');
    alert.acknowledge('op-1');
    expect(alert.status).toBe('ACKNOWLEDGED');

    expect(() => alert.resolve('ok')).toThrow(OperationsCenterDomainError);
    alert.resolve('Motorista retomou sinal na rodovia', 'op-1');
    expect(alert.status).toBe('RESOLVED');

    expect(() => alert.acknowledge('op-2')).toThrow(OperationsCenterDomainError);
  });

  it('parses valid realtime channels and rejects malformed channels', () => {
    const id = randomUUID();
    expect(parseRealtimeChannel('operations.overview').kind).toBe('OPERATIONS_OVERVIEW');
    expect(parseRealtimeChannel('user.self').kind).toBe('USER_SELF');
    expect(parseRealtimeChannel(`vehicle.${id}`)).toEqual({
      raw: `vehicle.${id}`,
      kind: 'VEHICLE',
      resourceId: id,
    });
    expect(parseRealtimeChannel(`trip.${id}`).kind).toBe('TRIP');

    expect(() => parseRealtimeChannel('vehicle.not-a-uuid')).toThrow(OperationsCenterDomainError);
    expect(() => parseRealtimeChannel('fleet.all')).toThrow(OperationsCenterDomainError);

    const env = buildRealtimeEnvelope({
      type: 'trip.updated',
      resourceType: 'trip',
      resourceId: id,
      resourceVersion: 5,
      data: { status: 'IN_PROGRESS' },
    });
    expect(env.resource.version).toBe(5);
    expect(env.event_id).toBeDefined();
  });
});
