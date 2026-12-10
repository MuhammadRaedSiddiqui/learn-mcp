-- Run only on the user's step-10 branch, as the Neon administrative login.
-- The connector and its password must already have been created by the user.
DO $roles$
DECLARE connector record;
DECLARE migration_owner record;
BEGIN
  SELECT * INTO connector FROM pg_roles WHERE rolname = 'learn_mcp_step_10_connector';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Create learn_mcp_step_10_connector privately with SQL in Neon first.';
  END IF;
  IF NOT connector.rolcanlogin OR connector.rolsuper OR connector.rolbypassrls
     OR connector.rolcreatedb OR connector.rolcreaterole OR connector.rolreplication
     OR connector.rolinherit THEN
    RAISE EXCEPTION 'The Step 10 connector must be an unprivileged NOINHERIT login with NOBYPASSRLS.';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_auth_members WHERE member = connector.oid) THEN
    RAISE EXCEPTION 'The Step 10 connector must not be a member of any other role.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'learn_mcp_step_10_owner') THEN
    CREATE ROLE learn_mcp_step_10_owner
      NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
  END IF;
  SELECT * INTO migration_owner FROM pg_roles WHERE rolname = 'learn_mcp_step_10_owner';
  IF migration_owner.rolcanlogin OR migration_owner.rolsuper OR migration_owner.rolbypassrls
     OR migration_owner.rolcreatedb OR migration_owner.rolcreaterole
     OR migration_owner.rolreplication OR migration_owner.rolinherit THEN
    RAISE EXCEPTION 'The Step 10 migration owner must be an unprivileged NOLOGIN role.';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_auth_members WHERE member = migration_owner.oid) THEN
    RAISE EXCEPTION 'The Step 10 migration owner must not inherit another role.';
  END IF;
  EXECUTE format('GRANT learn_mcp_step_10_owner TO %I', current_user);
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO learn_mcp_step_10_connector', current_database());
END
$roles$;
