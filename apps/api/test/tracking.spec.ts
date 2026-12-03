import { TrackingSession } from '../src/modules/tracking/domain/tracking-session.entity';
import { validatePositionItem } from '../src/modules/tracking/domain/position-validator';
import { TrackingDomainError } from '../src/modules/tracking/domain/tracking.types';

describe('Tracking Domain Entities & Validators', () => {
  it('enforces LGPD authorization reason and blocks ingestion after session close', () => {
    expect(() =>
      TrackingSession.open({
        tenantId: 't1',
        subjectType: 'VEHICLE',
        subjectId: 'v1',
        contextType: 'TRIP',
        contextId: 'trip-1',
        authorizationReason: '  ',
      }),
    ).toThrow(TrackingDomainError);

    const session = TrackingSession.open({
      tenantId: 't1',
      subjectType: 'VEHICLE',
      subjectId: 'v1',
      contextType: 'TRIP',
      contextId: 'trip-1',
      vehicleId: 'v1',
      authorizationReason: 'Viagem confirmada em execucao',
    });

    expect(session.isActive()).toBe(true);
    expect(() => session.assertCanIngest()).not.toThrow();

    session.close();
    expect(session.isActive()).toBe(false);
    expect(session.endedAt).toBeDefined();
    expect(() => session.assertCanIngest()).toThrow(TrackingDomainError);
  });

  it('validates GPS coordinates and telemetry ranges', () => {
    expect(() =>
      validatePositionItem({
        positionId: 'p1',
        recordedAtDevice: new Date(),
        latitude: -23.5505,
        longitude: -46.6333,
        accuracyM: 8,
        speedMps: 12.5,
        headingDeg: 180,
      }),
    ).not.toThrow();

    expect(() =>
      validatePositionItem({
        positionId: 'p2',
        recordedAtDevice: new Date(),
        latitude: 95,
        longitude: -46.6333,
      }),
    ).toThrow(TrackingDomainError);

    expect(() =>
      validatePositionItem({
        positionId: 'p3',
        recordedAtDevice: new Date(),
        latitude: -23.55,
        longitude: -46.63,
        headingDeg: 400,
      }),
    ).toThrow(TrackingDomainError);
  });
});
