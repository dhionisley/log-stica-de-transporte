# Tasks

## 1. Schema e Migrations

- [x] 1.1 Criar migration `infrastructure/migrations/0014_transport_boarding_dropoff_noshow.sql` com tabelas `transport.boardings`, `transport.boarding_events`, `transport.boarding_disputes`, `transport.pickup_waits`, `transport.passenger_cancellations`, `transport.dropoffs` e `transport.dropoff_events`, RLS obrigatório, FKs compostas e permissões seed.
- [x] 1.2 Atualizar `apps/api/test/migration-runner.integration-spec.ts` para verificar as novas tabelas no schema `transport`.

## 2. Domínio de Boarding, Dropoff, PickupWait e PassengerCancellation

- [x] 2.1 Implementar entidades e máquinas de estados puras em `apps/api/src/modules/boarding/domain` (`Boarding`, `Dropoff`, `PickupWait`, `PassengerCancellation`, `BoardingDispute`) e testes unitários em `apps/api/test/boarding.spec.ts`.

## 3. Infraestrutura, Aplicação e API REST

- [x] 3.1 Implementar `PostgresBoardingRepository`, `BoardingManagementService`, `BoardingController` e `BoardingModule` em `apps/api/src/modules/boarding`, registrando em `apps/api/src/app.module.ts`.

## 4. Testes de Integração e Verificação

- [x] 4.1 Implementar `apps/api/test/boarding.integration-spec.ts` e rodar `pnpm lint:api`, `pnpm build:api`, `pnpm test:api`, `pnpm lint:web`, `pnpm build:web`.
