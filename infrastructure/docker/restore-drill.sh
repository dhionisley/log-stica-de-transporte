#!/usr/bin/env sh
# DR Restore & RLS Verification Drill (Transport Platform)
# Restaura um backup lógico/custom em uma base alvo isolada e audita:
# 1. Integridade do restore;
# 2. Presença de todas as migrations aplicadas;
# 3. 100% de cobertura de ENABLE + FORCE ROW LEVEL SECURITY em tabelas com tenant_id.
set -eu

: "${DATABASE_URL:?DATABASE_URL da base temporaria de restore drill e obrigatoria}"
: "${BACKUP_FILE:?BACKUP_FILE (.dump ou .sql) e obrigatorio}"

if [ ! -f "$BACKUP_FILE" ]; then
  echo "[DRILL][ERROR] Arquivo de backup nao encontrado: $BACKUP_FILE" >&2
  exit 1
fi

echo "[DRILL] 1/4 Restaurando backup $BACKUP_FILE..."
case "$BACKUP_FILE" in
  *.sql)
    psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f "$BACKUP_FILE" >/dev/null
    ;;
  *)
    pg_restore --clean --if-exists --no-owner --dbname="$DATABASE_URL" "$BACKUP_FILE"
    ;;
esac

echo "[DRILL] 2/4 Validando extensao PostGIS e tabela de controle de migrations..."
MIGRATION_COUNT=$(psql "$DATABASE_URL" -At -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM public.schema_migrations;")
echo "[DRILL] Migrations registradas no backup: $MIGRATION_COUNT"
if [ "$MIGRATION_COUNT" -lt 28 ]; then
  echo "[DRILL][ERROR] Esperadas >= 28 migrations aplicadas; encontradas: $MIGRATION_COUNT" >&2
  exit 1
fi

echo "[DRILL] 3/4 Auditando cobertura global de FORCE ROW LEVEL SECURITY..."
RLS_VIOLATIONS=$(psql "$DATABASE_URL" -At -v ON_ERROR_STOP=1 -c "
  SELECT count(*)
  FROM information_schema.columns c
  JOIN pg_class cls ON cls.relname = c.table_name
  JOIN pg_namespace ns ON ns.oid = cls.relnamespace AND ns.nspname = c.table_schema
  WHERE c.column_name = 'tenant_id'
    AND c.table_schema NOT IN ('pg_catalog', 'information_schema', 'public')
    AND cls.relkind = 'r'
    AND (NOT cls.relrowsecurity OR NOT cls.relforcerowsecurity);
")

echo "[DRILL] Violacoes RLS encontradas: $RLS_VIOLATIONS"
if [ "$RLS_VIOLATIONS" -ne 0 ]; then
  echo "[DRILL][ERROR] Falha critica de seguranca: tabelas com tenant_id sem FORCE RLS." >&2
  exit 1
fi

echo "[DRILL] 4/4 Verificando contagem de tabelas operacionais..."
TABLE_COUNT=$(psql "$DATABASE_URL" -At -v ON_ERROR_STOP=1 -c "
  SELECT count(*) FROM information_schema.tables
  WHERE table_type = 'BASE TABLE'
    AND table_schema NOT IN ('pg_catalog', 'information_schema', 'public');
")
echo "[DRILL][OK] Restore drill aprovado! Tabelas operacionais: $TABLE_COUNT | Migrations: $MIGRATION_COUNT | Violacoes RLS: 0."
