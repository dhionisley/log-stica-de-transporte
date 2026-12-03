import { WorkService } from '../src/modules/work-services/domain/work-service.entity';
import {
  evaluateGeofenceExitEscalation,
  isPointInsidePolygon,
} from '../src/modules/work-services/domain/service-geofence.policy';
import { WorkServiceDomainError } from '../src/modules/work-services/domain/work-service.types';

describe('Service Geofence Lifecycle & Escalation Domain', () => {
  const now = new Date('2026-12-03T08:00:00.000Z');
  const startsAt = new Date('2026-12-03T10:00:00.000Z');
  const endsAt = new Date('2026-12-03T18:00:00.000Z');
  const deadline = new Date('2026-12-03T09:00:00.000Z');

  function makeAcceptedService(): WorkService {
    const ws = WorkService.create({
      tenantId: 't1',
      clientCompanyId: 'c1',
      employeeId: 'emp-1',
      locationId: 'loc-1',
      startsAt,
      endsAt,
      acceptanceDeadline: deadline,
      now,
    });
    ws.accept(new Date('2026-12-03T08:30:00.000Z'));
    return ws;
  }

  it('enforces employee, time window and geofence guards on start and completion', () => {
    const ws = makeAcceptedService();

    // Início precoce (1h antes -> bloqueado)
    expect(() =>
      ws.startExecution({
        employeeId: 'emp-1',
        isInsideGeofence: true,
        effectiveAt: new Date('2026-12-03T09:00:00.000Z'),
      }),
    ).toThrow(WorkServiceDomainError);

    // Fora da geofence (na janela -> bloqueado)
    expect(() =>
      ws.startExecution({
        employeeId: 'emp-1',
        isInsideGeofence: false,
        effectiveAt: new Date('2026-12-03T09:50:00.000Z'),
      }),
    ).toThrow(WorkServiceDomainError);

    // Funcionário incorreto -> bloqueado
    expect(() =>
      ws.startExecution({
        employeeId: 'emp-wrong',
        isInsideGeofence: true,
        effectiveAt: new Date('2026-12-03T09:50:00.000Z'),
      }),
    ).toThrow(WorkServiceDomainError);

    // Início válido (10 min antes, dentro da geofence)
    ws.startExecution({
      employeeId: 'emp-1',
      isInsideGeofence: true,
      effectiveAt: new Date('2026-12-03T09:50:00.000Z'),
    });
    expect(ws.status).toBe('ACTIVE');
    expect(ws.geofenceState).toBe('INSIDE_GEOFENCE');

    // Término antes de endsAt sem exceção -> bloqueado
    expect(() =>
      ws.completeExecution({
        employeeId: 'emp-1',
        isInsideGeofence: true,
        effectiveAt: new Date('2026-12-03T17:00:00.000Z'),
      }),
    ).toThrow(WorkServiceDomainError);

    // Término válido no horário final dentro da geofence
    ws.completeExecution({
      employeeId: 'emp-1',
      isInsideGeofence: true,
      effectiveAt: new Date('2026-12-03T18:05:00.000Z'),
    });
    expect(ws.status).toBe('COMPLETED');
  });

  it('keeps ACTIVE status on geofence exit/return and evaluates escalation without automatic blame', () => {
    const ws = makeAcceptedService();
    ws.startExecution({
      employeeId: 'emp-1',
      isInsideGeofence: true,
      effectiveAt: new Date('2026-12-03T09:55:00.000Z'),
    });

    ws.recordGeofenceExit(new Date('2026-12-03T12:00:00.000Z'));
    expect(ws.status).toBe('ACTIVE');
    expect(ws.geofenceState).toBe('OUTSIDE_GEOFENCE');

    const escNone = evaluateGeofenceExitEscalation(30);
    expect(escNone).toEqual({ level: 'NONE', blameAssigned: false });

    const escSup = evaluateGeofenceExitEscalation(400);
    expect(escSup).toEqual({ level: 'NOTIFY_SUPERVISOR', blameAssigned: false });

    const escClient = evaluateGeofenceExitEscalation(1000);
    expect(escClient).toEqual({ level: 'ESCALATE_CLIENT', blameAssigned: false });

    ws.recordGeofenceReturn(new Date('2026-12-03T12:20:00.000Z'));
    expect(ws.status).toBe('ACTIVE');
    expect(ws.geofenceState).toBe('INSIDE_GEOFENCE');
  });

  it('checks point containment in square polygon accurately', () => {
    const square = [
      { latitude: -23.56, longitude: -46.64 },
      { latitude: -23.56, longitude: -46.62 },
      { latitude: -23.54, longitude: -46.62 },
      { latitude: -23.54, longitude: -46.64 },
    ];
    expect(isPointInsidePolygon({ latitude: -23.55, longitude: -46.63 }, square)).toBe(true);
    expect(isPointInsidePolygon({ latitude: -23.60, longitude: -46.70 }, square)).toBe(false);
  });
});
