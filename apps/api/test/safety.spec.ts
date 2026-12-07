import { randomUUID } from 'node:crypto';
import { Occurrence } from '../src/modules/safety/domain/occurrence.entity';
import { EmergencySos } from '../src/modules/safety/domain/emergency-sos.entity';
import { SafetyDomainError } from '../src/modules/safety/domain/safety.types';

describe('Safety Domain — Occurrences & Emergency SOS', () => {
  it('enforces Occurrence OPEN -> IN_ANALYSIS -> RESOLVED -> CLOSED lifecycle', () => {
    const occ = Occurrence.open({
      tenantId: 't1',
      category: 'MECHANICAL_BREAKDOWN',
      severity: 'HIGH',
      description: 'Aquecimento no motor na rodovia',
    });

    expect(occ.status).toBe('OPEN');
    expect(() => occ.close()).toThrow(SafetyDomainError);

    occ.acknowledge();
    expect(occ.status).toBe('IN_ANALYSIS');

    occ.resolve();
    expect(occ.status).toBe('RESOLVED');

    occ.close();
    expect(occ.status).toBe('CLOSED');
  });

  it('enforces Emergency SOS priority CRITICAL and blocks closure without formal resolution', () => {
    const sos = EmergencySos.activate({
      tenantId: 't1',
      clientEventId: randomUUID(),
      initiatorType: 'PASSENGER',
      initiatorId: randomUUID(),
      tripId: randomUUID(),
      driverId: randomUUID(),
    });

    expect(sos.status).toBe('ACTIVE');
    expect(sos.priority).toBe('CRITICAL');
    expect(() => sos.close()).toThrow(SafetyDomainError);

    sos.acknowledge();
    expect(sos.status).toBe('HANDLING');
    expect(() => sos.close()).toThrow(SafetyDomainError);

    expect(() => sos.resolve('ok')).toThrow(SafetyDomainError);
    sos.resolve('Passageiro atendido com segurança e viatura acionada');
    expect(sos.status).toBe('RESOLVED');

    sos.close();
    expect(sos.status).toBe('CLOSED');
    expect(sos.closedAt).toBeDefined();
  });
});
