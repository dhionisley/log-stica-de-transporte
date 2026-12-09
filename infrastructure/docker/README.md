# Operação de Containers & DR Drill

## Subida em Produção (Docker Compose)

1. Crie um arquivo local **não versionado** `.env.prod` definindo:
   - `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD`
   - `DATABASE_URL` (apontando para a role de aplicação `transport_app` com `NOSUPERUSER NOBYPASSRLS` após bootstrap, ou role dedicada de migração no serviço `migrate`)
   - `REDIS_URL`
   - `ASSET_SIGNING_KEY` (chave HMAC de 32+ bytes gerada em cofre de segredos)
   - `CORS_ORIGINS` e `NEXT_PUBLIC_API_URL`
2. Execute:
   ```sh
   docker compose --env-file .env.prod -f docker-compose.prod.yml up -d --build
   ```
3. Ordem automática de boot garantida por healthchecks:
   `postgres (healthy)` → `migrate (completed_successfully)` → `api (healthy)` → `web`

## Restore Drill + Auditoria RLS

```sh
DATABASE_URL="postgresql://..." BACKUP_FILE="/backups/transport-latest.dump" \
  sh infrastructure/docker/restore-drill.sh
```

O script valida a restauração, exige no mínimo as 28 migrations oficiais da plataforma e falha com código de saída diferente de zero se qualquer tabela com `tenant_id` estiver sem `ENABLE` + `FORCE ROW LEVEL SECURITY`.
