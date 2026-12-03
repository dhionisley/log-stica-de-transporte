import { Boarding } from '../src/modules/boarding/domain/boarding.entity';
import { Dropoff } from '../src/modules/boarding/domain/dropoff.entity';
import { PickupWait } from '../src/modules/boarding/domain/pickup-wait.entity';
import { PassengerCancellation } from '../src/modules/boarding/domain/passenger-cancellation.entity';
import {
  BoardingDomainError,
  NO_SHOW_TOLERANCE_SECONDS,
  PASSENGER_CANCELLATION_CUTOFF_SECONDS,
} from '../src/modules/boarding/domain/boarding.types';

describe('Boarding, Dropoff, No-Show & Cancellation Domain', () => {
  const tenantId = '00000000-0000-0000-0000-000000000001';
  const tpId = '00000000-0000-0000-0000-000000000010';

  it('validates boarding regardless of confirmation order (driver-first or passenger-first)', () => {
    const b1 = Boarding.initialize({ tenantId, tripPassengerId: tpId });
    b1.confirmByDriver();
    expect(b1.state).toBe('DRIVER_CONFIRMED');
    b1.confirmByPassenger();
    expect(b1.state).toBe('VALIDATED');

    const b2 = Boarding.initialize({ tenantId, tripPassengerId: tpId });
    b2.confirmByPassenger();
    expect(b2.state).toBe('PASSENGER_CONFIRMED');
    b2.confirmByDriver();
    expect(b2.state).toBe('VALIDATED');
  });

  it('supports admin exception followed by passenger contestation preserving operational continuity', () => {
    const b = Boarding.initialize({ tenantId, tripPassengerId: tpId });
    b.confirmByDriver();
    b.applyAdminException(undefined, 'Passageiro sem bateria no celular');
    expect(b.state).toBe('OPERATIONALLY_ACCEPTED_PASSENGER_PENDING');
    expect(b.isOperationallyBoarded()).toBe(true);

    b.contestByPassenger('Não embarquei neste veículo');
    expect(b.state).toBe('CONTESTED');
    expect(b.isOperationallyBoarded()).toBe(true);
  });

  it('enforces 5-minute (300s) tolerance window before allowing NO_SHOW', () => {
    const arrivedAt = new Date('2026-12-10T08:00:00.000Z');
    const wait = PickupWait.start({ tenantId, tripPassengerId: tpId, vehicleArrivedAt: arrivedAt });
    expect(wait.toleranceSeconds).toBe(NO_SHOW_TOLERANCE_SECONDS);

    // 4 minutos depois -> bloqueado
    const fourMinLater = new Date(arrivedAt.getTime() + 240_000);
    expect(() => wait.closeAsNoShow(undefined, fourMinLater)).toThrow(BoardingDomainError);

    // 5 minutos depois -> permitido
    const fiveMinLater = new Date(arrivedAt.getTime() + 300_000);
    wait.closeAsNoShow(undefined, fiveMinLater);
    expect(wait.result).toBe('NO_SHOW');
  });

  it('enforces 30-minute (1800s) passenger cancellation cutoff and allows admin exception', () => {
    const pickupAt = new Date('2026-12-10T09:00:00.000Z');

    // 45 minutos antes -> permitido
    const okCancel = PassengerCancellation.requestRegular({
      tenantId,
      tripPassengerId: tpId,
      scheduledPickupAt: pickupAt,
      reason: 'Mudança de escala',
      now: new Date(pickupAt.getTime() - 45 * 60_000),
    });
    expect(okCancel.cutoffSnapshotSeconds).toBe(PASSENGER_CANCELLATION_CUTOFF_SECONDS);
    expect(okCancel.cancellationType).toBe('PASSENGER_REGULAR');

    // 15 minutos antes -> bloqueado para passageiro regular
    expect(() =>
      PassengerCancellation.requestRegular({
        tenantId,
        tripPassengerId: tpId,
        scheduledPickupAt: pickupAt,
        reason: 'Atraso pessoal',
        now: new Date(pickupAt.getTime() - 15 * 60_000),
      }),
    ).toThrow(BoardingDomainError);

    // Exceção administrativa dentro dos 15 min -> permitida
    const adminCancel = PassengerCancellation.applyAdminException({
      tenantId,
      tripPassengerId: tpId,
      reason: 'Emergência autorizada pela supervisão',
      now: new Date(pickupAt.getTime() - 15 * 60_000),
    });
    expect(adminCancel.cancellationType).toBe('ADMIN_EXCEPTION');
  });

  it('validates dropoff in either confirmation order without releasing seat prematurely', () => {
    const d = Dropoff.initialize({ tenantId, tripPassengerId: tpId });
    d.confirmByPassenger();
    expect(d.state).toBe('PASSENGER_CONFIRMED_DROPOFF');
    expect(d.isValidated()).toBe(false);

    d.confirmByDriver();
    expect(d.state).toBe('VALIDATED_DROPOFF');
    expect(d.isValidated()).toBe(true);
  });
});
