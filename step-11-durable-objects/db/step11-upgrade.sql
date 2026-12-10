-- REVIEW ONLY until the user approves. Run separately in neondb and stockroom_enterprise

-- on the step-11 Neon branch. Never select an earlier branch. No passwords in this file.

BEGIN;

SELECT pg_advisory_xact_lock(5030501);

DO $preflight$
DECLARE expected record;
BEGIN
  IF current_database() NOT IN ('neondb', 'stockroom_enterprise') THEN
    RAISE EXCEPTION 'Select neondb or stockroom_enterprise on the step-11 branch.';
  END IF;
  IF to_regclass('public.schema_migrations') IS NULL THEN
    RAISE EXCEPTION 'Expected a copy of the fully migrated Step 09 database.';
  END IF;
  FOR expected IN SELECT * FROM (VALUES
    ('001_flat_sales.sql', '6e9eb3629f82af49d2db81abcf6505f4ef9826e516b95e69f178b43bcb1e6be8'),
    ('002_first_normal_form.sql', '83f55c2c8bd37cf58538d24ab52f89634d20f98e6db3c9ec76f44b4167d88c02'),
    ('003_second_normal_form.sql', '75ef84edfdc4b7e6c98986aa0beca99a80037bdac7230499f075c4639dfe5211'),
    ('004_third_normal_form.sql', 'a2430e20ea7007a50b8283d22e81fca729ce8d47f3b7988fc3c8dd139cd0b2d8'),
    ('005_tenant_isolation.sql', 'c2df8487057c39d84d33029c319b0208bd37ac38ab4c006b7d3d43567fec2a7e'),
    ('006_step_07_connector.sql', '2279e3984afd8ba7e602575956128984e6a9ac3fe3fcf8f6538bb13308d0600c'),
    ('007_company_settings.sql', '77ecbcf0473e035e4febb42acb5407fe985b658807d51b17e9e12a29c972d6e2'),
    ('008_semantic_search.sql', '0c75f87ab4fad3e71812345f8aea03654f40461aa1ae6579cc10577615d2802f'),
    ('009_vector_indexes.sql', '9b7993ca0f3e7601c138e86f4e65b240e10d3fb97d873cdd917cc21f7341794a'),
    ('010_step_09_connector.sql', 'df0621d0e52149aa2aeb29a6956204fe6f7966600c7f307493eb545497d74f2e')
  ) AS inherited(filename, checksum) LOOP
    IF NOT EXISTS (SELECT 1 FROM public.schema_migrations m
      WHERE m.filename = expected.filename AND m.checksum = expected.checksum) THEN
      RAISE EXCEPTION 'Missing or changed inherited migration: %', expected.filename;
    END IF;
  END LOOP;
END
$preflight$;

-- Run only on the user's step-11 branch, as the Neon administrative login.
-- The connector and its password must already have been created by the user.
DO $roles$
DECLARE connector record;
DECLARE migration_owner record;
BEGIN
  SELECT * INTO connector FROM pg_roles WHERE rolname = 'learn_mcp_step_11_connector';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Create learn_mcp_step_11_connector privately with SQL in Neon first.';
  END IF;
  IF NOT connector.rolcanlogin OR connector.rolsuper OR connector.rolbypassrls
     OR connector.rolcreatedb OR connector.rolcreaterole OR connector.rolreplication
     OR connector.rolinherit THEN
    RAISE EXCEPTION 'The Step 11 connector must be an unprivileged NOINHERIT login with NOBYPASSRLS.';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_auth_members WHERE member = connector.oid) THEN
    RAISE EXCEPTION 'The Step 11 connector must not be a member of any other role.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'learn_mcp_step_11_owner') THEN
    CREATE ROLE learn_mcp_step_11_owner
      NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
  END IF;
  SELECT * INTO migration_owner FROM pg_roles WHERE rolname = 'learn_mcp_step_11_owner';
  IF migration_owner.rolcanlogin OR migration_owner.rolsuper OR migration_owner.rolbypassrls
     OR migration_owner.rolcreatedb OR migration_owner.rolcreaterole
     OR migration_owner.rolreplication OR migration_owner.rolinherit THEN
    RAISE EXCEPTION 'The Step 11 migration owner must be an unprivileged NOLOGIN role.';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_auth_members WHERE member = migration_owner.oid) THEN
    RAISE EXCEPTION 'The Step 11 migration owner must not inherit another role.';
  END IF;
  EXECUTE format('GRANT learn_mcp_step_11_owner TO %I', current_user);
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO learn_mcp_step_11_connector', current_database());
END
$roles$;


-- A Neon administrative login may carry BYPASSRLS. Use it only to provision
-- the database and to assume a dedicated owner that is subject to forced RLS.
DO $bootstrap$
DECLARE
  app_schema record;
  app_table record;
BEGIN
  EXECUTE format('GRANT CREATE ON DATABASE %I TO learn_mcp_step_11_owner', current_database());
  EXECUTE format('REVOKE TEMPORARY, CREATE ON DATABASE %I FROM PUBLIC', current_database());

  REVOKE CREATE ON SCHEMA public FROM PUBLIC;
  CREATE TABLE IF NOT EXISTS public.schema_migrations (
    filename text PRIMARY KEY,
    checksum text NOT NULL,
    applied_at timestamptz NOT NULL DEFAULT now()
  );
  REVOKE ALL ON TABLE public.schema_migrations FROM PUBLIC;
  GRANT SELECT, INSERT ON TABLE public.schema_migrations TO learn_mcp_step_11_owner;

  -- A branch inherited from Step 05 already has these schemas and tables.
  FOR app_schema IN
    SELECT nspname FROM pg_namespace
    WHERE nspname IN ('sales', 'staging', 'sales_1nf', 'sales_2nf')
      AND nspowner <> 'learn_mcp_step_11_owner'::regrole
  LOOP
    EXECUTE format('ALTER SCHEMA %I OWNER TO learn_mcp_step_11_owner', app_schema.nspname);
  END LOOP;
  FOR app_table IN
    SELECT n.nspname, c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE (n.nspname, c.relname) IN (
      ('sales', 'customers'), ('sales', 'categories'), ('sales', 'products'),
      ('sales', 'orders'), ('sales', 'order_items'), ('staging', 'flat_sales'),
      ('sales', 'company_settings'), ('sales', 'policy_documents'), ('sales', 'policy_passages'),
      ('sales_1nf', 'lines'), ('sales_2nf', 'orders'), ('sales_2nf', 'order_items')
    ) AND c.relkind = 'r' AND c.relowner <> 'learn_mcp_step_11_owner'::regrole
  LOOP
    EXECUTE format(
      'ALTER TABLE %I.%I OWNER TO learn_mcp_step_11_owner', app_table.nspname, app_table.relname
    );
  END LOOP;
END
$bootstrap$;


SET LOCAL ROLE learn_mcp_step_11_owner;

DO $step11_0$
DECLARE recorded text;
BEGIN
  SELECT checksum INTO recorded FROM public.schema_migrations WHERE filename = '011_step_11_connector.sql';
  IF recorded IS NULL THEN
-- Runs only on the Step 11 branch; historical migration checksums stay intact.
GRANT USAGE ON SCHEMA sales, staging TO learn_mcp_step_11_connector;
GRANT SELECT ON ALL TABLES IN SCHEMA sales, staging TO learn_mcp_step_11_connector;
GRANT INSERT ON sales.orders, sales.order_items TO learn_mcp_step_11_connector;
GRANT INSERT, UPDATE ON sales.company_settings TO learn_mcp_step_11_connector;
GRANT SELECT, INSERT, UPDATE, DELETE ON sales.policy_documents, sales.policy_passages TO learn_mcp_step_11_connector;
DO $revoke_previous$
DECLARE old_role record;
BEGIN
  FOR old_role IN SELECT rolname FROM pg_roles
    WHERE rolname IN ('learn_mcp_step_06_connector', 'learn_mcp_step_07_connector', 'learn_mcp_step_08_connector', 'learn_mcp_step_09_connector')
  LOOP
    EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA sales, staging FROM %I', old_role.rolname);
    EXECUTE format('REVOKE ALL ON SCHEMA sales, staging FROM %I', old_role.rolname);
  END LOOP;
END
$revoke_previous$;

    INSERT INTO public.schema_migrations (filename, checksum)
      VALUES ('011_step_11_connector.sql', '87d95d690cc8cd32220ce5bfa01070611ef374fe55265188e65be54b19109dc8');
  ELSIF recorded <> '87d95d690cc8cd32220ce5bfa01070611ef374fe55265188e65be54b19109dc8' THEN
    RAISE EXCEPTION 'Applied migration changed: 011_step_11_connector.sql';
  END IF;
END
$step11_0$;

DO $step11_1$
DECLARE recorded text;
BEGIN
  SELECT checksum INTO recorded FROM public.schema_migrations WHERE filename = '012_company_playbook_settings.sql';
  IF recorded IS NULL THEN
-- Plain company data only. Caller identity and admin permissions live in the
-- verified Step 7 request context, never in tool arguments or these text fields.
CREATE TABLE sales.company_playbook_settings (
  org_id TEXT PRIMARY KEY CHECK (char_length(org_id) BETWEEN 1 AND 200),
  sales_targets TEXT NOT NULL CHECK (char_length(sales_targets) BETWEEN 1 AND 2000),
  product_terms TEXT NOT NULL CHECK (char_length(product_terms) BETWEEN 1 AND 4000),
  sign_off_steps TEXT NOT NULL CHECK (char_length(sign_off_steps) BETWEEN 1 AND 2000),
  revision BIGINT NOT NULL DEFAULT 1 CHECK (revision > 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE sales.company_playbook_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales.company_playbook_settings FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON sales.company_playbook_settings FOR ALL TO PUBLIC
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

REVOKE ALL ON sales.company_playbook_settings FROM PUBLIC;
REVOKE TRUNCATE ON sales.company_playbook_settings FROM CURRENT_USER;
GRANT SELECT, INSERT, UPDATE ON sales.company_playbook_settings
  TO learn_mcp_step_11_connector;

    INSERT INTO public.schema_migrations (filename, checksum)
      VALUES ('012_company_playbook_settings.sql', '850aa4e61e9b9ff79a6dab6c11250ae0b8a88460a5ebdf15fadd228834e48cd7');
  ELSIF recorded <> '850aa4e61e9b9ff79a6dab6c11250ae0b8a88460a5ebdf15fadd228834e48cd7' THEN
    RAISE EXCEPTION 'Applied migration changed: 012_company_playbook_settings.sql';
  END IF;
END
$step11_1$;

DO $verify$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_class
    WHERE oid = 'sales.company_playbook_settings'::regclass
      AND relrowsecurity AND relforcerowsecurity
      AND relowner = 'learn_mcp_step_11_owner'::regrole) THEN
    RAISE EXCEPTION 'Playbook table must have forced RLS and the Step 11 owner.';
  END IF;
END
$verify$;

COMMIT;
