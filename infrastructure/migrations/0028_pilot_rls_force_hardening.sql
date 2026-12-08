-- Milestone M14: Hardening Global de RLS — garante FORCE ROW LEVEL SECURITY em 100% das tabelas tenant-scoped

DO $$
DECLARE
  rec record;
BEGIN
  FOR rec IN
    SELECT n.nspname AS schema_name, c.relname AS table_name
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE c.relkind = 'r'
      AND n.nspname IN (
        'platform', 'iam', 'crm', 'workforce', 'fleet', 'service',
        'transport', 'tracking', 'safety', 'billing', 'fiscal',
        'reporting', 'audit', 'integration'
      )
      AND c.relrowsecurity = true
      AND c.relforcerowsecurity = false
  LOOP
    EXECUTE format('ALTER TABLE %I.%I FORCE ROW LEVEL SECURITY', rec.schema_name, rec.table_name);
  END LOOP;
END $$;
