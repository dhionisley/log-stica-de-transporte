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
import { PostgresWorkServiceRepository } from '../modules/work-services/infrastructure/postgres-work-service.repository';
import { WorkServiceManagementService } from '../modules/work-services/application/work-service-management.service';
import { PostgresTransportRequestRepository } from '../modules/transport-requests/infrastructure/postgres-transport-request.repository';
import { TransportRequestManagementService } from '../modules/transport-requests/application/transport-request-management.service';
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
  secondHotelId?: string;
  driverId?: string;
  vanId?: string;
  contractId?: string;
  plannedTripId?: string;
  completedTripId?: string;
}

const PILOT_TENANT_SLUG = 'stafftrans-hotelaria';

/**
 * Popula um ambiente piloto realista para empresa de fornecimento e transporte
 * de trabalhadores para hotéis (multi-hotel, escalas/turnos, pedidos e rotas).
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
  const locationRepo = new PostgresLocationRepository(pool);
  const locationService = new LocationManagementService(pool, locationRepo, clientRepo, outboxRepo);
  const workServiceService = new WorkServiceManagementService(
    pool,
    new PostgresWorkServiceRepository(pool),
    clientRepo,
    workforceRepo,
    locationRepo,
    outboxRepo,
  );
  const requestService = new TransportRequestManagementService(
    pool,
    new PostgresTransportRequestRepository(pool),
    clientRepo,
    workforceRepo,
    locationRepo,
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
    legalName: 'StaffTrans Hotelaria & Equipes S/A',
    commercialName: 'StaffTrans Hotelaria',
    slug: PILOT_TENANT_SLUG,
  });
  await tenantService.activateTenant(tenant.id);

  // 2 Hotéis contratantes
  const hotel1 = await clientService.create(tenant.id, {
    legalName: 'Atlântico Hotelaria e Turismo S/A',
    commercialName: 'Grand Hotel Atlântico',
    taxId: '33.000.167/0001-01',
  });
  const hotel2 = await clientService.create(tenant.id, {
    legalName: 'Costa Azul Resorts Ltda',
    commercialName: 'Resort Costa Azul',
    taxId: '45.111.222/0001-88',
  });

  // Motorista
  const pDrv = await workforceService.createPerson(tenant.id, {
    fullName: 'Carlos Alberto (Motorista)',
    documentRef: '529.982.247-25',
    phone: '(21) 98800-1001',
  });
  const driver = await workforceService.createDriver(tenant.id, {
    personId: pDrv.id,
    licenseNumber: 'CNH-HTL-2026',
    licenseCategory: 'D',
    licenseExpiresAt: new Date('2029-12-31T00:00:00.000Z'),
  });

  // 3 Trabalhadores de hotelaria (multi-hotel)
  const pPax1 = await workforceService.createPerson(tenant.id, {
    fullName: 'Ana Paula Ferreira',
    preferredName: 'Camareira / Governança',
    documentRef: '111.444.777-35',
    phone: '(21) 99111-2201',
  });
  const emp1 = await workforceService.createEmployee(tenant.id, {
    personId: pPax1.id,
    platformAccountStatus: 'LINKED',
  });

  const pPax2 = await workforceService.createPerson(tenant.id, {
    fullName: 'Bruno Henrique Silva',
    preferredName: 'Garçom / A&B',
    documentRef: '390.533.447-05',
    phone: '(21) 99111-2202',
  });
  const emp2 = await workforceService.createEmployee(tenant.id, {
    personId: pPax2.id,
    platformAccountStatus: 'LINKED',
  });

  const pPax3 = await workforceService.createPerson(tenant.id, {
    fullName: 'Carla Mendes Souza',
    preferredName: 'Auxiliar de Cozinha',
    documentRef: '714.287.938-60',
    phone: '(21) 99111-2203',
  });
  const emp3 = await workforceService.createEmployee(tenant.id, {
    personId: pPax3.id,
    platformAccountStatus: 'LINKED',
  });

  // Vínculos multi-hotel (Ana atende ambos os hotéis!)
  await workforceService.createEmployment(tenant.id, {
    employeeId: emp1.id,
    clientCompanyId: hotel1.id,
    externalEmployeeCode: 'GOV-001',
  });
  await workforceService.createEmployment(tenant.id, {
    employeeId: emp1.id,
    clientCompanyId: hotel2.id,
    externalEmployeeCode: 'GOV-CA-01',
  });
  await workforceService.createEmployment(tenant.id, {
    employeeId: emp2.id,
    clientCompanyId: hotel1.id,
    externalEmployeeCode: 'GAR-002',
  });
  await workforceService.createEmployment(tenant.id, {
    employeeId: emp3.id,
    clientCompanyId: hotel2.id,
    externalEmployeeCode: 'COZ-003',
  });

  // Frota de Vans
  const van = await vehicleService.create(tenant.id, {
    fleetCode: 'VAN-HTL-01',
    plate: 'HTL1A01',
    category: 'VAN',
    capacity: 15,
  });
  await vehicleService.create(tenant.id, {
    fleetCode: 'VAN-HTL-02',
    plate: 'HTL2B02',
    category: 'MINIBUS',
    capacity: 26,
  });

  // Locais: Ponto de Encontro + 2 Unidades de Hotel com Geofence
  const pickupHub = await locationService.create(tenant.id, {
    name: 'Ponto de Encontro — Terminal Centro',
    locationType: 'PASSENGER_PICKUP',
    addressStructured: {
      street: 'Av. Presidente Vargas',
      number: '500',
      neighborhood: 'Centro',
      city: 'Rio de Janeiro',
      state: 'RJ',
      postalCode: '20071-000',
    },
    point: { latitude: -22.9035, longitude: -43.1825 },
    geofenceRadiusMeters: 200,
  });

  const hotel1Site = await locationService.create(tenant.id, {
    clientCompanyId: hotel1.id,
    name: 'Grand Hotel Atlântico — Portaria de Serviço',
    locationType: 'CLIENT_SITE',
    addressStructured: {
      street: 'Av. Atlântica',
      number: '1702',
      neighborhood: 'Copacabana',
      city: 'Rio de Janeiro',
      state: 'RJ',
      postalCode: '22021-001',
    },
    point: { latitude: -22.9672, longitude: -43.1785 },
    geofenceRadiusMeters: 250,
  });

  const hotel2Site = await locationService.create(tenant.id, {
    clientCompanyId: hotel2.id,
    name: 'Resort Costa Azul — Entrada Colaboradores',
    locationType: 'CLIENT_SITE',
    addressStructured: {
      street: 'Av. Lúcio Costa',
      number: '4200',
      neighborhood: 'Barra da Tijuca',
      city: 'Rio de Janeiro',
      state: 'RJ',
      postalCode: '22630-011',
    },
    point: { latitude: -23.0102, longitude: -43.3465 },
    geofenceRadiusMeters: 300,
  });

  // Serviços / Turnos programados nos Hotéis
  const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
  tomorrow.setHours(7, 0, 0, 0);
  const shift1 = await workServiceService.create(tenant.id, {
    clientCompanyId: hotel1.id,
    employeeId: emp1.id,
    locationId: hotel1Site.id,
    startsAt: tomorrow.toISOString(),
    endsAt: new Date(tomorrow.getTime() + 8 * 60 * 60 * 1000).toISOString(),
    acceptanceDeadline: new Date(tomorrow.getTime() - 2 * 60 * 60 * 1000).toISOString(),
  });
  await workServiceService.accept(tenant.id, shift1.id, { source: 'MOBILE_APP' });

  await workServiceService.create(tenant.id, {
    clientCompanyId: hotel2.id,
    employeeId: emp3.id,
    locationId: hotel2Site.id,
    startsAt: new Date(tomorrow.getTime() + 7 * 60 * 60 * 1000).toISOString(),
    endsAt: new Date(tomorrow.getTime() + 15 * 60 * 60 * 1000).toISOString(),
    acceptanceDeadline: new Date(tomorrow.getTime() + 5 * 60 * 60 * 1000).toISOString(),
  });

  // Pedido de transporte do Hotel
  const transportReq = await requestService.create(tenant.id, {
    clientCompanyId: hotel1.id,
    requestedPickupAt: new Date(tomorrow.getTime() - 45 * 60 * 1000).toISOString(),
    requestedArrivalAt: tomorrow.toISOString(),
    pickupLocationId: pickupHub.id,
    destinationLocationId: hotel1Site.id,
    passengers: [{ employeeId: emp1.id }, { employeeId: emp2.id }],
  });
  await requestService.submit(tenant.id, transportReq.id);

  await optGovService.createPolicy(tenant.id, {
    policyName: 'DEFAULT',
    activate: true,
    description: 'Política padrão para transporte de equipes hoteleiras',
  });

  // Contrato com o Hotel
  const contract = await contractService.createContract(tenant.id, {
    clientCompanyId: hotel1.id,
    contractNumber: 'CTR-HTL-2026-01',
    title: 'Transporte de Equipes — Grand Hotel Atlântico',
  });
  const ver = await contractService.createContractVersion(tenant.id, contract.id, {
    validFrom: '2026-01-01T00:00:00.000Z',
    billingCycleType: 'MONTHLY',
    currencyCode: 'BRL',
    rules: [
      {
        ruleCode: 'VAN_HOTEL_TURNO',
        ruleType: 'COMPOSITE',
        priority: 10,
        parameters: {
          description: 'Base rota hotel + trabalhador embarcado',
          conditions: { vehicleCategories: ['VAN', 'MINIBUS'] },
          components: [
            { componentCode: 'BASE', ruleType: 'PER_TRIP', unitPrice: '180.00' },
            { componentCode: 'PAX', ruleType: 'PER_PASSENGER', unitPrice: '14.00' },
          ],
        },
      },
    ],
  });
  await contractService.activateContractVersion(tenant.id, contract.id, ver.id);

  // Rota 1: Planejada para o turno da manhã no Grand Hotel Atlântico
  const plannedTrip = await tripService.planTrip(tenant.id, {
    clientCompanyId: hotel1.id,
    plannedStartAt: new Date(tomorrow.getTime() - 45 * 60 * 1000),
    plannedEndAt: tomorrow,
    stops: [
      {
        sequenceNo: 1,
        stopType: 'PICKUP',
        locationSnapshot: { name: 'Ponto de Encontro — Terminal Centro' },
        point: { latitude: -22.9035, longitude: -43.1825 },
      },
      {
        sequenceNo: 2,
        stopType: 'DROPOFF',
        locationSnapshot: { name: 'Grand Hotel Atlântico — Portaria de Serviço' },
        point: { latitude: -22.9672, longitude: -43.1785 },
      },
    ],
    passengers: [
      { employeeId: emp1.id, pickupSequenceNo: 1, dropoffSequenceNo: 2 },
      { employeeId: emp2.id, pickupSequenceNo: 1, dropoffSequenceNo: 2 },
    ],
  });

  // Rota 2: Concluída (pronta para cálculo de pré-fatura do hotel)
  const completedTrip = await tripService.planTrip(tenant.id, {
    clientCompanyId: hotel1.id,
    plannedStartAt: new Date('2026-12-05T06:15:00.000Z'),
    plannedEndAt: new Date('2026-12-05T07:00:00.000Z'),
    driverId: driver.id,
    vehicleId: van.id,
    stops: [
      {
        sequenceNo: 1,
        stopType: 'PICKUP',
        locationSnapshot: { name: 'Ponto de Encontro — Terminal Centro' },
        point: { latitude: -22.9035, longitude: -43.1825 },
      },
      {
        sequenceNo: 2,
        stopType: 'DROPOFF',
        locationSnapshot: { name: 'Grand Hotel Atlântico — Portaria de Serviço' },
        point: { latitude: -22.9672, longitude: -43.1785 },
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
    clientCompanyId: hotel1.id,
    secondHotelId: hotel2.id,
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
