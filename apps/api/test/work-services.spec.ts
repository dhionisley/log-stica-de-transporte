import { WorkService } from '../src/modules/work-services/domain/work-service.entity';
import { ServiceAcceptance } from '../src/modules/work-services/domain/service-acceptance.entity';
import { WithdrawalRequest } from '../src/modules/work-services/domain/withdrawal-request.entity';
import { SchedulingConflictDetector } from '../src/modules/work-services/domain/scheduling-conflict-detector';
import { WorkServiceDomainError } from '../src/modules/work-services/domain/work-service.types';

describe('WorkServices & Scheduling Domain', () => {
  const tenantId = '00000000-0000-0000-0000-000000000001';
  const companyAId = '00000000-0000-0000-0000-000000000010';
  const employeeId = '00000000-0000-0000-0000-000000000020';
  const locationAId = '00000000-0000-0000-0000-000000000030';
  const locationBId = '00000000-0000-0000-0000-000000000031';

  const baseNow = new Date('2026-12-01T08:00:00.000Z');
  const hour = 60 * 60 * 1000;

  function makeService(overrides?: {
    id?: string;
    locationId?: string;
    startsAt?: Date;
    endsAt?: Date;
    acceptanceDeadline?: Date;
    now?: Date;
  }): WorkService {
    const startsAt = overrides?.startsAt ?? new Date(baseNow.getTime() + 10 * hour);
    const endsAt = overrides?.endsAt ?? new Date(startsAt.getTime() + 8 * hour);
    const acceptanceDeadline =
      overrides?.acceptanceDeadline ?? new Date(startsAt.getTime() - 2 * hour);

    return WorkService.create({
      id: overrides?.id,
      tenantId,
      clientCompanyId: companyAId,
      employeeId,
      locationId: overrides?.locationId ?? locationAId,
      startsAt,
      endsAt,
      acceptanceDeadline,
      now: overrides?.now ?? baseNow,
    });
  }

  describe('WorkService Aggregate Lifecycle', () => {
    it('creates a valid work service in OFFERED status', () => {
      const ws = makeService();
      expect(ws.id).toBeDefined();
      expect(ws.status).toBe('OFFERED');
      expect(ws.version).toBe(1);
    });

    it('rejects scheduling in the past or with invalid time bounds', () => {
      expect(() =>
        makeService({
          startsAt: new Date(baseNow.getTime() - hour),
          endsAt: new Date(baseNow.getTime() + 2 * hour),
          acceptanceDeadline: new Date(baseNow.getTime() - 2 * hour),
        }),
      ).toThrow(WorkServiceDomainError);

      expect(() =>
        makeService({
          startsAt: new Date(baseNow.getTime() + 5 * hour),
          endsAt: new Date(baseNow.getTime() + 4 * hour),
          acceptanceDeadline: new Date(baseNow.getTime() + 2 * hour),
        }),
      ).toThrow(WorkServiceDomainError);

      expect(() =>
        makeService({
          startsAt: new Date(baseNow.getTime() + 5 * hour),
          endsAt: new Date(baseNow.getTime() + 10 * hour),
          acceptanceDeadline: new Date(baseNow.getTime() + 6 * hour),
        }),
      ).toThrow(WorkServiceDomainError);
    });

    it('accepts an offered service before deadline and completes it', () => {
      const ws = makeService();
      const beforeDeadline = new Date(ws.acceptanceDeadline.getTime() - 1000);

      ws.accept(beforeDeadline);
      expect(ws.status).toBe('ACCEPTED');

      ws.complete(new Date(ws.endsAt.getTime() + 1000));
      expect(ws.status).toBe('COMPLETED');
    });

    it('refuses an offered service before deadline', () => {
      const ws = makeService();
      ws.refuse(new Date(ws.acceptanceDeadline.getTime() - 1000));
      expect(ws.status).toBe('REFUSED');
    });

    it('expires and rejects acceptance after acceptanceDeadline', () => {
      const ws = makeService();
      const afterDeadline = new Date(ws.acceptanceDeadline.getTime() + 60_000);

      expect(ws.isOfferExpired(afterDeadline)).toBe(true);
      expect(ws.effectiveStatus(afterDeadline)).toBe('EXPIRED');

      expect(() => ws.accept(afterDeadline)).toThrow(WorkServiceDomainError);
      expect(ws.status).toBe('EXPIRED');
    });
  });

  describe('ServiceAcceptance & WithdrawalRequest Entities', () => {
    it('requires a reason when decision is REFUSE', () => {
      const ws = makeService();
      expect(() =>
        ServiceAcceptance.create({
          tenantId,
          workServiceId: ws.id,
          decision: 'REFUSE',
        }),
      ).toThrow(WorkServiceDomainError);

      const validRefusal = ServiceAcceptance.create({
        tenantId,
        workServiceId: ws.id,
        decision: 'REFUSE',
        reason: 'Compromisso pessoal inadiável',
      });
      expect(validRefusal.decision).toBe('REFUSE');
      expect(validRefusal.reason).toBe('Compromisso pessoal inadiável');
    });

    it('handles withdrawal approval and rejection rules', () => {
      const ws = makeService();
      const w1 = WithdrawalRequest.create({
        tenantId,
        workServiceId: ws.id,
        requestedBy: employeeId,
        reason: 'Emergência médica',
      });

      expect(w1.status).toBe('PENDING');
      w1.approve('00000000-0000-0000-0000-000000000099', 'Substituto alocado');
      expect(w1.status).toBe('APPROVED');
      expect(() => w1.reject('00000000-0000-0000-0000-000000000099', 'Tarde demais')).toThrow(
        WorkServiceDomainError,
      );

      const w2 = WithdrawalRequest.create({
        tenantId,
        workServiceId: ws.id,
        requestedBy: employeeId,
        reason: 'Solicitação simples',
      });
      expect(() => w2.reject('00000000-0000-0000-0000-000000000099', '')).toThrow(
        WorkServiceDomainError,
      );
      w2.reject('00000000-0000-0000-0000-000000000099', 'Sem substituto disponível');
      expect(w2.status).toBe('REJECTED');
    });
  });

  describe('SchedulingConflictDetector', () => {
    it('detects direct time overlap for the same employee', () => {
      const existing = makeService({
        startsAt: new Date(baseNow.getTime() + 10 * hour),
        endsAt: new Date(baseNow.getTime() + 18 * hour),
      });
      existing.accept(new Date(baseNow.getTime() + hour));

      const result = SchedulingConflictDetector.detect(
        {
          employeeId,
          locationId: locationAId,
          startsAt: new Date(baseNow.getTime() + 14 * hour),
          endsAt: new Date(baseNow.getTime() + 20 * hour),
        },
        [existing],
        baseNow,
      );

      expect(result.hasConflict).toBe(true);
      expect(result.conflicts[0].type).toBe('TIME_OVERLAP');
    });

    it('enforces minimum travel time between different locations', () => {
      const existing = makeService({
        locationId: locationAId,
        startsAt: new Date(baseNow.getTime() + 10 * hour),
        endsAt: new Date(baseNow.getTime() + 14 * hour),
      });
      existing.accept(new Date(baseNow.getTime() + hour));

      // Apenas 30 minutos de intervalo para outro local -> deve conflitar (< 60 min)
      const shortGap = SchedulingConflictDetector.detect(
        {
          employeeId,
          locationId: locationBId,
          startsAt: new Date(baseNow.getTime() + 14.5 * hour),
          endsAt: new Date(baseNow.getTime() + 18 * hour),
        },
        [existing],
        baseNow,
      );

      expect(shortGap.hasConflict).toBe(true);
      expect(shortGap.conflicts[0].type).toBe('INSUFFICIENT_TRAVEL_TIME');
      expect(shortGap.conflicts[0].actualGapMinutes).toBe(30);
      expect(shortGap.conflicts[0].requiredGapMinutes).toBe(60);

      // Mesmo local logo em seguida -> 0 min de deslocamento -> sem conflito
      const sameLocation = SchedulingConflictDetector.detect(
        {
          employeeId,
          locationId: locationAId,
          startsAt: new Date(baseNow.getTime() + 14 * hour),
          endsAt: new Date(baseNow.getTime() + 18 * hour),
        },
        [existing],
        baseNow,
      );
      expect(sameLocation.hasConflict).toBe(false);

      // 60 minutos de intervalo para outro local -> sem conflito
      const sufficientGap = SchedulingConflictDetector.detect(
        {
          employeeId,
          locationId: locationBId,
          startsAt: new Date(baseNow.getTime() + 15 * hour),
          endsAt: new Date(baseNow.getTime() + 19 * hour),
        },
        [existing],
        baseNow,
      );
      expect(sufficientGap.hasConflict).toBe(false);
    });

    it('ignores expired, refused or cancelled offers when checking conflicts', () => {
      const refused = makeService({
        startsAt: new Date(baseNow.getTime() + 10 * hour),
        endsAt: new Date(baseNow.getTime() + 18 * hour),
      });
      refused.refuse(new Date(baseNow.getTime() + hour));

      const expired = makeService({
        startsAt: new Date(baseNow.getTime() + 10 * hour),
        endsAt: new Date(baseNow.getTime() + 18 * hour),
        acceptanceDeadline: new Date(baseNow.getTime() + 2 * hour),
      });

      const result = SchedulingConflictDetector.detect(
        {
          employeeId,
          locationId: locationAId,
          startsAt: new Date(baseNow.getTime() + 12 * hour),
          endsAt: new Date(baseNow.getTime() + 16 * hour),
        },
        [refused, expired],
        new Date(baseNow.getTime() + 3 * hour), // Após o deadline da oferta expirada
      );

      expect(result.hasConflict).toBe(false);
    });
  });
});
