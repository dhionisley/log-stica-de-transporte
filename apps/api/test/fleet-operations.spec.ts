import { VehicleInspection } from '../src/modules/fleet-operations/domain/vehicle-inspection.entity';
import {
  VehicleHandover,
  detectHandoverDivergences,
} from '../src/modules/fleet-operations/domain/vehicle-handover.entity';
import { FleetOperationsDomainError } from '../src/modules/fleet-operations/domain/fleet-operations.types';

describe('Fleet Operations Domain — Inspections & Handover', () => {
  it('classifies weekly inspections accurately and enforces ISO week format', () => {
    expect(() =>
      VehicleInspection.submit({
        tenantId: 't1',
        vehicleId: 'v1',
        inspectionWeek: '2026-99',
        driverId: 'd1',
        odometer: 10000,
        items: [{ itemCode: 'BRAKES', result: 'OK', severity: 'NONE' }],
      }),
    ).toThrow(FleetOperationsDomainError);

    const valid = VehicleInspection.submit({
      tenantId: 't1',
      vehicleId: 'v1',
      inspectionWeek: '2026-W49',
      driverId: 'd1',
      odometer: 10000,
      items: [{ itemCode: 'BRAKES', result: 'OK', severity: 'NONE' }],
    });
    expect(valid.status).toBe('VALID');
    expect(valid.requiresVehicleBlock()).toBe(false);

    const findings = VehicleInspection.submit({
      tenantId: 't1',
      vehicleId: 'v1',
      inspectionWeek: '2026-W49',
      driverId: 'd1',
      odometer: 10100,
      items: [{ itemCode: 'WIPER', result: 'ISSUE', severity: 'NON_CRITICAL', notes: 'Palheta gasta' }],
    });
    expect(findings.status).toBe('VALID_WITH_FINDINGS');
    expect(findings.requiresVehicleBlock()).toBe(false);

    const critical = VehicleInspection.submit({
      tenantId: 't1',
      vehicleId: 'v1',
      inspectionWeek: '2026-W49',
      driverId: 'd1',
      odometer: 10200,
      items: [{ itemCode: 'BRAKES', result: 'CRITICAL_FAILURE', severity: 'CRITICAL', notes: 'Vazamento freio' }],
    });
    expect(critical.status).toBe('FAILED_CRITICAL');
    expect(critical.requiresVehicleBlock()).toBe(true);
  });

  it('detects handover divergences (odometer, fuel, new damage) without deleting records', () => {
    const now = new Date();
    const divs = detectHandoverDivergences(
      {
        id: 'r1',
        recordType: 'OUTGOING',
        driverId: 'd1',
        odometer: 50000,
        fuelLevel: 80,
        damages: [{ area: 'BUMPER_FRONT', description: 'Risco leve' }],
        recordedAt: now,
      },
      {
        id: 'r2',
        recordType: 'INCOMING',
        driverId: 'd2',
        odometer: 50020,
        fuelLevel: 50,
        damages: [
          { area: 'BUMPER_FRONT', description: 'Risco leve' },
          { area: 'DOOR_LEFT', description: 'Amassado novo' },
        ],
        recordedAt: now,
      },
    );

    expect(divs.map((d) => d.divergenceType)).toEqual([
      'ODOMETER_MISMATCH',
      'FUEL_LEVEL_MISMATCH',
      'NEW_DAMAGE_REPORTED',
    ]);

    const h = VehicleHandover.open({
      tenantId: 't1',
      vehicleId: 'v1',
      outgoingDriverId: 'd1',
      incomingDriverId: 'd2',
    });
    h.markOutgoingRecorded('d1');
    h.completeWithComparison('d2', divs.length);
    expect(h.status).toBe('COMPLETED_WITH_DIVERGENCE');
  });
});
