# Runbook de Disaster Recovery — Backup, Restore Drill & Integridade RLS

**Escopo:** PostgreSQL 17 + PostGIS 3.5 + Redis 7 (Milestone M14)  
**Princípio:** Nenhum backup é considerado válido sem teste automatizado de restauração.

---

## 1. Estratégia de Backup
- **PostgreSQL/PostGIS:** Backup físico contínuo (WAL archiving / PITR) + snapshots diários criptografados em storage S3-compatible isolado.
- **Portabilidade por Tenant (LGPD):** Pacote JSON com checksum SHA-256 gerado via `POST /reporting/portability` (`reporting.export_jobs`).
- **Migrations Versionadas:** Todas as 27 migrations (`infrastructure/migrations/0001`..`0027`) rastreadas em `platform.schema_migrations` com SHA-256 imutável.

## 2. Procedimento de Restore Drill (Banco Limpo)
1. Provisionar instância/banco temporário de validação (`restore_drill_<timestamp>`).
2. Restaurar o dump/snapshot físico ou executar o runner portável:
   ```bash
   DATABASE_URL="postgresql://..." pnpm db:migrate
   ```
3. Executar a bateria de integridade pós-restore:
   - Conferir que todas as migrations de `0001` a `0027` constam em `platform.schema_migrations` com checksums idênticos aos arquivos do repositório.
   - Executar a consulta de **Auditoria Global de RLS** (também validada automaticamente em CI por `pilot-e2e-hardening.integration-spec.ts`):
     ```sql
     SELECT n.nspname AS schema_name, c.relname AS table_name, c.relrowsecurity, c.relforcerowsecurity
     FROM pg_class c
     JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE c.relkind = 'r'
       AND n.nspname IN ('platform','iam','crm','workforce','fleet','service','transport','tracking','safety','billing','fiscal','reporting','audit','integration')
       AND EXISTS (
         SELECT 1 FROM information_schema.columns col
         WHERE col.table_schema = n.nspname AND col.table_name = c.relname AND col.column_name = 'tenant_id'
       )
       AND (NOT c.relrowsecurity OR NOT c.relforcerowsecurity);
     ```
     **Critério de aceite:** 0 linhas retornadas.
   - Validar isolamento de leitura com role não-privilegiada `NOSUPERUSER NOBYPASSRLS` (`transport_app`).
4. Registrar tempo total de restauração (RTO observado) e timestamp do último WAL restaurado (RPO observado).
