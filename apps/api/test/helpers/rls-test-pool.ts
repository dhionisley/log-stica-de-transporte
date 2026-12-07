import { Pool } from 'pg';

const APP_ROLE = 'transport_app';
const APP_PASS = 'transport';

/**
 * Cria (se necessário) a role não-superuser `transport_app` (NOSUPERUSER NOBYPASSRLS),
 * concede permissões em todos os schemas da aplicação no banco de teste recém-migrado
 * e retorna um `Pool` conectado com essa role para que as políticas RLS do PostgreSQL
 * sejam aplicadas de verdade durante os testes de integração.
 */
export async function createRlsAppPool(
  adminDbPool: Pool,
  baseConnectionString: string,
  dbName: string,
): Promise<Pool> {
  await adminDbPool.query(`
    DO $$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${APP_ROLE}') THEN
        CREATE ROLE ${APP_ROLE} LOGIN PASSWORD '${APP_PASS}' NOSUPERUSER NOBYPASSRLS;
      END IF;
    END $$;
  `);

  const schemasRes = await adminDbPool.query<{ schema_name: string }>(
    `SELECT schema_name
     FROM information_schema.schemata
     WHERE schema_name IN (
       'public', 'platform', 'iam', 'crm', 'workforce',
       'fleet', 'service', 'transport', 'tracking', 'safety',
       'billing', 'fiscal', 'notifications', 'reporting',
       'audit', 'integration'
     )`,
  );

  for (const { schema_name } of schemasRes.rows) {
    await adminDbPool.query(`GRANT USAGE ON SCHEMA "${schema_name}" TO ${APP_ROLE}`);
    await adminDbPool.query(
      `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA "${schema_name}" TO ${APP_ROLE}`,
    );
    await adminDbPool.query(
      `GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA "${schema_name}" TO ${APP_ROLE}`,
    );
  }

  const url = new URL(baseConnectionString);
  url.username = APP_ROLE;
  url.password = APP_PASS;
  url.pathname = `/${dbName}`;
  const pool = new Pool({ connectionString: url.toString(), max: 5 });
  pool.on('error', () => undefined);
  return pool;
}
