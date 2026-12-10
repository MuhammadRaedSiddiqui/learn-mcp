-- Provision the dedicated migration owner through the Neon administrative login.
DO $owner$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'learn_mcp_step_09_owner') THEN
    CREATE ROLE learn_mcp_step_09_owner
      NOLOGIN NOSUPERUSER NOCREATEDB CREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
  END IF;
  EXECUTE format('GRANT learn_mcp_step_09_owner TO %I', current_user);
END
$owner$;

SET LOCAL ROLE learn_mcp_step_09_owner;

DO $connector$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'learn_mcp_step_09_connector') THEN
    CREATE ROLE learn_mcp_step_09_connector
      LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
  END IF;
END
$connector$;
