-- Provision the dedicated migration owner through the Neon administrative login.
DO $owner$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'learn_mcp_step_20_owner') THEN
    CREATE ROLE learn_mcp_step_20_owner
      NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
  END IF;
  EXECUTE format('GRANT learn_mcp_step_20_owner TO %I', current_user);
END
$owner$;

DO $connector$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'learn_mcp_step_20_connector') THEN
    CREATE ROLE learn_mcp_step_20_connector
      LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
  END IF;
END
$connector$;

-- Scheduled dispatch drops the connector's business privileges to this role.
DO $outbox$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'learn_mcp_step_20_outbox') THEN
    CREATE ROLE learn_mcp_step_20_outbox
      NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
  END IF;
  GRANT learn_mcp_step_20_outbox TO learn_mcp_step_20_connector;
END
$outbox$;

