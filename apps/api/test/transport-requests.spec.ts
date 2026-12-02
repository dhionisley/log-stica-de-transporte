import { TransportRequest } from '../src/modules/transport-requests/domain/transport-request.entity';
import {
  StaleTransportRequestVersionError,
  TransportRequestDomainError,
} from '../src/modules/transport-requests/domain/transport-request.types';

describe('TransportRequest Domain, Immutable Versioning & Review Invalidation', () => {
  const tenantId = '00000000-0000-0000-0000-000000000001';
  const companyId = '00000000-0000-0000-0000-000000000010';
  const emp1 = '00000000-0000-0000-0000-000000000021';
  const emp2 = '00000000-0000-0000-0000-000000000022';
  const pickupLoc1 = '00000000-0000-0000-0000-000000000031';
  const pickupLoc2 = '00000000-0000-0000-0000-000000000032';
  const destLoc = '00000000-0000-0000-0000-000000000033';

  const pickupAtV1 = new Date('2026-12-10T08:00:00.000Z');
  const arrivalAtV1 = new Date('2026-12-10T09:00:00.000Z');

  it('creates a transport request in DRAFT with immutable version 1', () => {
    const { request, initialVersion } = TransportRequest.create({
      tenantId,
      clientCompanyId: companyId,
      requestedPickupAt: pickupAtV1,
      requestedArrivalAt: arrivalAtV1,
      pickupLocationId: pickupLoc1,
      destinationLocationId: destLoc,
      passengers: [{ employeeId: emp1 }],
    });

    expect(request.status).toBe('DRAFT');
    expect(request.currentVersionNo).toBe(1);
    expect(initialVersion.versionNo).toBe(1);
    expect(initialVersion.passengers).toHaveLength(1);
    expect(initialVersion.changes).toHaveLength(0);
  });

  it('rejects creation without passengers or with duplicate passengers', () => {
    expect(() =>
      TransportRequest.create({
        tenantId,
        clientCompanyId: companyId,
        requestedPickupAt: pickupAtV1,
        passengers: [],
      }),
    ).toThrow(TransportRequestDomainError);

    expect(() =>
      TransportRequest.create({
        tenantId,
        clientCompanyId: companyId,
        requestedPickupAt: pickupAtV1,
        passengers: [{ employeeId: emp1 }, { employeeId: emp1 }],
      }),
    ).toThrow(TransportRequestDomainError);
  });

  it('rejects arrival earlier than or equal to pickup time', () => {
    expect(() =>
      TransportRequest.create({
        tenantId,
        clientCompanyId: companyId,
        requestedPickupAt: pickupAtV1,
        requestedArrivalAt: pickupAtV1,
        passengers: [{ employeeId: emp1 }],
      }),
    ).toThrow(TransportRequestDomainError);
  });

  it('creates immutable revisions and computes structured field-level diff', () => {
    const { request, initialVersion } = TransportRequest.create({
      tenantId,
      clientCompanyId: companyId,
      requestedPickupAt: pickupAtV1,
      requestedArrivalAt: arrivalAtV1,
      pickupLocationId: pickupLoc1,
      destinationLocationId: destLoc,
      passengers: [{ employeeId: emp1 }],
    });

    request.submit();
    expect(request.status).toBe('SUBMITTED');

    const pickupAtV2 = new Date('2026-12-10T08:30:00.000Z');
    const v2 = request.revise(initialVersion, {
      requestedPickupAt: pickupAtV2,
      requestedArrivalAt: arrivalAtV1,
      pickupLocationId: pickupLoc2,
      destinationLocationId: destLoc,
      passengers: [
        { employeeId: emp1, specialRequirements: { wheelchair: true } },
        { employeeId: emp2 },
      ],
      changeSummary: 'Adicionado passageiro e ajustado horário',
    });

    expect(request.currentVersionNo).toBe(2);
    expect(request.status).toBe('SUBMITTED');
    expect(v2.versionNo).toBe(2);
    expect(initialVersion.versionNo).toBe(1);
    expect(initialVersion.passengers).toHaveLength(1); // v1 intacta

    const paths = v2.changes.map((c) => c.fieldPath);
    expect(paths).toContain('requestedPickupAt');
    expect(paths).toContain('pickupLocationId');
    expect(paths).toContain(`passengers.${emp1}`);
    expect(paths).toContain(`passengers.${emp2}`);
  });

  it('enforces review invalidation when confirming or rejecting a stale version', () => {
    const { request, initialVersion } = TransportRequest.create({
      tenantId,
      clientCompanyId: companyId,
      requestedPickupAt: pickupAtV1,
      passengers: [{ employeeId: emp1 }],
    });

    request.submit();

    // Revisão concorrente gera versão 2
    request.revise(initialVersion, {
      requestedPickupAt: new Date('2026-12-10T09:00:00.000Z'),
      passengers: [{ employeeId: emp1 }, { employeeId: emp2 }],
    });

    // Tentativa de confirmar versão 1 deve ser invalidada
    expect(() => request.confirm(1)).toThrow(StaleTransportRequestVersionError);
    expect(() => request.reject(1, 'Sem frota')).toThrow(StaleTransportRequestVersionError);

    // Confirmar versão 2 (corrente) tem sucesso
    request.confirm(2);
    expect(request.status).toBe('CONFIRMED');
  });

  it('prevents revisions, resubmission or cancellation after CONFIRMED', () => {
    const { request, initialVersion } = TransportRequest.create({
      tenantId,
      clientCompanyId: companyId,
      requestedPickupAt: pickupAtV1,
      passengers: [{ employeeId: emp1 }],
    });

    request.submit();
    request.confirm(1);

    expect(() =>
      request.revise(initialVersion, {
        requestedPickupAt: new Date('2026-12-10T10:00:00.000Z'),
        passengers: [{ employeeId: emp1 }],
      }),
    ).toThrow(TransportRequestDomainError);

    expect(() => request.submit()).toThrow(TransportRequestDomainError);
    expect(() => request.cancel('Tarde demais')).toThrow(TransportRequestDomainError);
  });

  it('requires mandatory reason when rejecting a submitted request', () => {
    const { request } = TransportRequest.create({
      tenantId,
      clientCompanyId: companyId,
      requestedPickupAt: pickupAtV1,
      passengers: [{ employeeId: emp1 }],
    });

    request.submit();

    expect(() => request.reject(1, '   ')).toThrow(TransportRequestDomainError);
    request.reject(1, 'Fora da janela operacional contratada');
    expect(request.status).toBe('REJECTED');
    expect(request.rejectionReason).toBe('Fora da janela operacional contratada');
  });
});
