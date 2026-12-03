# Design: Mobile Offline Sync Protocol (M5.2)

## Contexto e Arquitetura

O protocolo de sincronização offline implementa o contrato definido em `offline-sync-plataforma-transporte.md`, `api-contracts-plataforma-transporte.md` (Seções 23, 24 e 25) e `data-model-plataforma-transporte.md` (Seção 45).

O dispositivo móvel nunca é autoridade final: ele registra intenção/evidência em comandos imutáveis com `client_event_id` e envia lotes ao servidor. O servidor autentica, deduplica, valida regras de domínio e devolve o resultado item a item junto com um novo `nextServerCursor`.

## Modelo de Dados (`0015_mobile_offline_sync.sql`)

1. `integration.mobile_devices`: registro de dispositivos por `(tenant_id, device_public_id)` com `platform`, `app_version`, `status` (`ACTIVE`/`REVOKED`), `last_seen_at` e RLS obrigatório.
2. `integration.mobile_commands`: histórico de comandos recebidos com `UNIQUE (tenant_id, client_event_id)`, `device_id`, `actor_id`, `aggregate_type`, `aggregate_id`, `known_version`, `device_recorded_at`, `server_received_at`, `command_type`, `payload`, `status` (`APPLIED`, `ALREADY_APPLIED`, `ACCEPTED_LATE`, `CONFLICT`, `REJECTED`), `clock_anomaly` boolean, `resolution` jsonb e RLS obrigatório.

## Reconciliação Semântica

- Comandos suportados inicialmente:
  - `ConfirmDriverBoarding`
  - `ConfirmPassengerBoarding`
  - `ConfirmDriverDropoff`
  - `ConfirmPassengerDropoff`
  - `StartPickupWait`
  - `CloseNoShow`
  - `CancelPassenger`
- Cada comando do lote é processado isoladamente para que um conflito ou rejeição em um item não invalide os demais comandos válidos do lote.
- Se `client_event_id` já existir em `integration.mobile_commands` para o tenant, o servidor retorna imediatamente `status: 'ALREADY_APPLIED'` com a resolução armazenada.
- Anomalia de relógio (`clockAnomaly: true`) é sinalizada quando `|device_recorded_at - server_received_at| > 15 minutos`, preservando ambos timestamps sem sobrescrever `device_recorded_at`.
- Evento tardio válido (`server_received_at - device_recorded_at > 60s` e aceito pelas invariantes de domínio) é classificado como `ACCEPTED_LATE`.
- Conflitos de versão otimista ou transições já divergentes no servidor são classificados como `CONFLICT` ou `REJECTED` com código de erro machine-readable.

## Cursor e Full Resync

- O cursor segue o formato opaco base64url contendo timestamp ISO do servidor (`v1:<iso>`).
- Caso `lastServerCursor` seja enviado em formato inválido ou anterior a 7 dias, o servidor marca `fullResyncRequired: true` sem descartar os comandos enviados no lote.
