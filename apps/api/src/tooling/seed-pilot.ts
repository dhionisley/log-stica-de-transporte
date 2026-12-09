import { Pool } from 'pg';
import { PostgresOutboxRepository } from '../modules/outbox/infrastructure/postgres-outbox.repository';
import { PostgresTenantRepository } from '../modules/platform/infrastructure/postgres-tenant.repository';
import { TenantManagementService } from '../modules/platform/application/tenant-management.service';
import { PostgresClientCompanyRepository } from '../modules/clients/infrastructure/postgres-client-company.repository';
import { ClientCompanyManagementService } from '../modules/clients/application/client-company-management.service';
import { PostgresWorkforceRepository } from '../modules/workforce/infrastructure/postgres-workforce.repository';
import { WorkforceManagementService } from '../modules/workforce/application/workforce-management.service';
import { PostgresVehicleRepository } from '../modules/fleet/infrastructure/postgres-vehicle.repository';
import { VehicleManagementService } from '../modules/fleet/application/vehicle-management.service';
import { PostgresLocationRepository } from '../modules/locations/infrastructure/postgres-location.repository';
import { LocationManagementService } from '../modules/locations/application/location-management.service';
import { PostgresTripRepository } from '../modules/trips/infrastructure/postgres-trip.repository';
import { TripManagementService } from '../modules/trips/application/trip-management.service';
import { PostgresOptimizationGovernanceRepository } from '../modules/planning/infrastructure/postgres-optimization-governance.repository';
import { HaversineRoutingProviderAdapter } from '../modules/planning/infrastructure/haversine-routing-provider.adapter';
import { OptimizationGovernanceService } from '../modules/planning/application/optimization-governance.service';
import { PostgresContractRepository } from '../modules/billing/infrastructure/postgres-contract.repository';
import { ContractManagementService } from '../modules/billing/application/contract-management.service';

export interface PilotSeedSummary {
  alreadySeeded: boolean;
  tenantId: string;
  tenantSlug: string;
  clientCompanyId?: string;
  driverId?: string;
  vanId?: string;
  contractId?: string;
  plannedTripId?: string;
  completedTripId?: string;
}

const PILOT_TENANT_SLUG = 'empresa-piloto';

/**
 * Popula um ambiente piloto completo e idempotente para o Painel Web e Apps Mobile.
 * Se o tenant `empresa-piloto` já existir, retorna seus dados sem duplicar registros.
 */
export async function seedPilotEnvironment(pool: Pool): Promise<PilotSeedSummary> {
  const existing = await pool.query<{ id: string }>(
    `SELECT id FROM platform.tenants WHERE slug = $1`,
    [PILOT_TENANT_SLUG],
  );
  if (existing.rows[0]) {
    return {
      alreadySeeded: true,
      tenantId: existing.rows[0].id,
      tenantSlug: PILOT_TENANT_SLUG,
    };
  }

  const outboxRepo = new PostgresOutboxRepository();
  const tenantService = new TenantManagementService(pool, new PostgresTenantRepository(), outboxRepo);
  const clientRepo = new PostgresClientCompanyRepository(pool);
  const clientService = new ClientCompanyManagementService(pool, clientRepo, outboxRepo);
  const workforceRepo = new PostgresWorkforceRepository(pool);
  const workforceService = new WorkforceManagementService(pool, workforceRepo, outboxRepo);
  const vehicleRepo = new PostgresVehicleRepository(pool);
  const vehicleService = new VehicleManagementService(pool, vehicleRepo, workforceRepo, outboxRepo);
  const locationService = new LocationManagementService(
    pool,
    new PostgresLocationRepository(pool),
    clientRepo,
    outboxRepo,
  );
  const tripRepo = new PostgresTripRepository(pool);
  const tripService = new TripManagementService(
    pool,
    tripRepo,
    clientRepo,
    workforceRepo,
    vehicleRepo,
    outboxRepo,
  );
  const optGovService = new OptimizationGovernanceService(
    pool,
    new PostgresOptimizationGovernanceRepository(pool),
    new HaversineRoutingProviderAdapter(),
    outboxRepo,
  );
  const contractService = new ContractManagementService(
    pool,
    new PostgresContractRepository(pool),
    outboxRepo,
  );

  const tenant = await tenantService.provisionTenant({
    legalName: 'Transportadora Piloto S/A',
    slug: PILOT_TENANT_SLUG,
  });
  await tenantService.activateTenant(tenant.id);

  const client = await clientService.create(tenant.id, {
    legalName: 'Indústria Horizonte S/A',
    commercialName: 'Horizonte Industrial',
    taxId: '33.000.167/0001-01',
  });

  const pDrv = await workforceService.createPerson(tenant.id, {
    fullName: 'Carlos Motorista Piloto',
    documentRef: '529.982.247-25',
  });
  const driver = await workforceService.createDriver(tenant.id, {
    personId: pDrv.id,
    licenseNumber: 'CNH-PILOT-2026',
    licenseCategory: 'D',
    licenseExpiresAt: new Date('2029-12-31T00:00:00.000Z'),
  });

  const pPax1 = await workforceService.createPerson(tenant.id, {
    fullName: 'Ana Passageira Piloto',
    documentRef: '111.444.777-35',
  });
  const emp1 = await workforceService.createEmployee(tenant.id, { personId: pPax1.id });

  const pPax2 = await workforceService.createPerson(tenant.id, {
    fullName: 'Bruno Passageiro Piloto',
    documentRef: '390.533.447-05',
  });
  const emp2 = await workforceService.createEmployee(tenant.id, { personId: pPax2.id });

  const van = await vehicleService.create(tenant.id, {
    fleetCode: 'VAN-PLT-01',
    plate: 'PLT1A01',
    category: 'VAN',
    capacity: 15,
  });
  await vehicleService.create(tenant.id, {
    fleetCode: 'BUS-PLT-01',
    plate: 'PLT2B02',
    category: 'BUS',
    capacity: 40,
  });

  await locationService.create(tenant.id, {
    clientCompanyId: client.id,
    name: 'Terminal Central Piloto',
    locationType: 'STOP_POINT',
    addressStructured: {
      street: 'Av. Paulista',
      number: '1000',
      neighborhood: 'Bela Vista',
      city: 'São Paulo',
      state: 'SP',
      postalCode: '01310-100',
    },
    point: { latitude: -23.561414, longitude: -46.655881 },
    geofenceRadiusMeters: 250,
  });
  await locationService.create(tenant.id, {
    clientCompanyId: client.id,
    name: 'Planta Industrial Horizonte',
    locationType: 'CLIENT_SITE',
    addressStructured: {
      street: 'Rod. Anhanguera',
      number: 'Km 22',
      neighborhood: 'Perus',
      city: 'São Paulo',
      state: 'SP',
      postalCode: '05275-000',
    },
    point: { latitude: -23.468, longitude: -46.77 },
    geofenceRadiusMeters: 400,
  });

  await optGovService.createPolicy(tenant.id, {
    policyName: 'DEFAULT',
    activate: true,
    description: 'Política padrão inicial do piloto',
  });

  const contract = await contractService.createContract(tenant.id, {
    clientCompanyId: client.id,
    contractNumber: 'CTR-PILOTO-001',
    title: 'Fretamento Turno Industrial Horizonte',
  });
  const ver = await contractService.createContractVersion(tenant.id, contract.id, {
    validFrom: '2026-01-01T00:00:00.000Z',
    billingCycleType: 'MONTHLY',
    currencyCode: 'BRL',
    rules: [
      {
        ruleCode: 'VAN_TURNO_STD',
        ruleType: 'COMPOSITE',
        priority: 10,
        parameters: {
          description: 'Base viagem + passageiro transportado',
          conditions: { vehicleCategories: ['VAN', 'BUS'] },
          components: [
            { componentCode: 'BASE', ruleType: 'PER_TRIP', unitPrice: '200.00' },
            { componentCode: 'PAX', ruleType: 'PER_PASSENGER', unitPrice: '15.00' },
          ],
        },
      },
    ],
  });
  await contractService.activateContractVersion(tenant.id, contract.id, ver.id);

  // Viagem 1: Planejada (sem recursos alocados, pronta para testar OptimizationEngine no Web)
  const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
  const plannedTrip = await tripService.planTrip(tenant.id, {
    clientCompanyId: client.id,
    plannedStartAt: tomorrow,
    plannedEndAt: new Date(tomorrow.getTime() + 90 * 60 * 1000),
    stops: [
      {
        sequenceNo: 1,
        stopType: 'PICKUP',
        locationSnapshot: { name: 'Terminal Central Piloto' },
        point: { latitude: -23.561414, longitude: -46.655881 },
      },
      {
        sequenceNo: 2,
        stopType: 'DROPOFF',
        locationSnapshot: { name: 'Planta Industrial Horizonte' },
        point: { latitude: -23.468, longitude: -46.77 },
      },
    ],
    passengers: [
      { employeeId: emp1.id, pickupSequenceNo: 1, dropoffSequenceNo: 2 },
      { employeeId: emp2.id, pickupSequenceNo: 1, dropoffSequenceNo: 2 },
    ],
  });

  // Viagem 2: Concluída (pronta para calcular pré-fatura/fatura e KPIs no Web)
  const completedTrip = await tripService.planTrip(tenant.id, {
    clientCompanyId: client.id,
    plannedStartAt: new Date('2026-12-05T07:00:00.000Z'),
    plannedEndAt: new Date('2026-12-05T08:30:00.000Z'),
    driverId: driver.id,
    vehicleId: van.id,
    stops: [
      {
        sequenceNo: 1,
        stopType: 'PICKUP',
        locationSnapshot: { name: 'Terminal Central Piloto' },
        point: { latitude: -23.561414, longitude: -46.655881 },
      },
      {
        sequenceNo: 2,
        stopType: 'DROPOFF',
        locationSnapshot: { name: 'Planta Industrial Horizonte' },
        point: { latitude: -23.468, longitude: -46.77 },
      },
    ],
    passengers: [
      { employeeId: emp1.id, pickupSequenceNo: 1, dropoffSequenceNo: 2 },
      { employeeId: emp2.id, pickupSequenceNo: 1, dropoffSequenceNo: 2 },
    ],
  });
  await tripService.confirmTrip(tenant.id, completedTrip.id);
  await tripService.dispatchTrip(tenant.id, completedTrip.id);
  await tripService.completeTrip(tenant.id, completedTrip.id);

  return {
    alreadySeeded: false,
    tenantId: tenant.id,
    tenantSlug: PILOT_TENANT_SLUG,
    clientCompanyId: client.id,
    driverId: driver.id,
    vanId: van.id,
    contractId: contract.id,
    plannedTripId: plannedTrip.id,
    completedTripId: completedTrip.id,
  };
}

if (require.main === module) {
  const databaseUrl =
    process.env.DATABASE_URL ?? 'postgresql://transport:transport@127.0.0.1:5432/transport';
  const pool = new Pool({ connectionString: databaseUrl });
  seedPilotEnvironment(pool)
    .then((summary) => {
      console.log(JSON.stringify(summary, null, 2));
      return pool.end();
    })
    .catch(async (err) => {
      console.error('Pilot seed failed:', err);
      await pool.end();
      process.exit(1);
    });
}
