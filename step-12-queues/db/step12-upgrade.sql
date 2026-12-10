-- Run separately in neondb and stockroom_enterprise, only on the new Step 12 branch

-- on the step-12 Neon branch. Never select an earlier branch. No passwords in this file.

BEGIN;

SELECT pg_advisory_xact_lock(5030501);

DO $preflight$
DECLARE expected record;
BEGIN
  IF current_database() NOT IN ('neondb', 'stockroom_enterprise') THEN
    RAISE EXCEPTION 'Select neondb or stockroom_enterprise on the step-12 branch.';
  END IF;
  IF to_regclass('public.schema_migrations') IS NULL THEN
    RAISE EXCEPTION 'Expected a copy of the fully migrated Step 11 database.';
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
    ('010_step_09_connector.sql', 'df0621d0e52149aa2aeb29a6956204fe6f7966600c7f307493eb545497d74f2e'),
    ('011_step_10_connector.sql', '87d95d690cc8cd32220ce5bfa01070611ef374fe55265188e65be54b19109dc8'),
    ('012_company_playbook_settings.sql', '850aa4e61e9b9ff79a6dab6c11250ae0b8a88460a5ebdf15fadd228834e48cd7')
  ) AS inherited(filename, checksum) LOOP
    IF NOT EXISTS (SELECT 1 FROM public.schema_migrations m
      WHERE m.filename = expected.filename AND m.checksum = expected.checksum) THEN
      RAISE EXCEPTION 'Missing or changed inherited migration: %', expected.filename;
    END IF;
  END LOOP;
END
$preflight$;

-- Run only on the user's step-12 branch, as the Neon administrative login.
-- The connector and its password must already have been created by the user.
DO $roles$
DECLARE connector record;
DECLARE migration_owner record;
BEGIN
  SELECT * INTO connector FROM pg_roles WHERE rolname = 'learn_mcp_step_12_connector';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Create learn_mcp_step_12_connector privately with SQL in Neon first.';
  END IF;
  IF NOT connector.rolcanlogin OR connector.rolsuper OR connector.rolbypassrls
     OR connector.rolcreatedb OR connector.rolcreaterole OR connector.rolreplication
     OR connector.rolinherit THEN
    RAISE EXCEPTION 'The Step 12 connector must be an unprivileged NOINHERIT login with NOBYPASSRLS.';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_auth_members WHERE member = connector.oid) THEN
    RAISE EXCEPTION 'The Step 12 connector must not be a member of any other role.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'learn_mcp_step_12_owner') THEN
    CREATE ROLE learn_mcp_step_12_owner
      NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
  END IF;
  SELECT * INTO migration_owner FROM pg_roles WHERE rolname = 'learn_mcp_step_12_owner';
  IF migration_owner.rolcanlogin OR migration_owner.rolsuper OR migration_owner.rolbypassrls
     OR migration_owner.rolcreatedb OR migration_owner.rolcreaterole
     OR migration_owner.rolreplication OR migration_owner.rolinherit THEN
    RAISE EXCEPTION 'The Step 12 migration owner must be an unprivileged NOLOGIN role.';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_auth_members WHERE member = migration_owner.oid) THEN
    RAISE EXCEPTION 'The Step 12 migration owner must not inherit another role.';
  END IF;
  EXECUTE format('GRANT learn_mcp_step_12_owner TO %I', current_user);
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO learn_mcp_step_12_connector', current_database());
END
$roles$;


-- A Neon administrative login may carry BYPASSRLS. Use it only to provision
-- the database and to assume a dedicated owner that is subject to forced RLS.
DO $bootstrap$
DECLARE
  app_schema record;
  app_table record;
BEGIN
  EXECUTE format('GRANT CREATE ON DATABASE %I TO learn_mcp_step_12_owner', current_database());
  EXECUTE format('REVOKE TEMPORARY, CREATE ON DATABASE %I FROM PUBLIC', current_database());

  REVOKE CREATE ON SCHEMA public FROM PUBLIC;
  CREATE TABLE IF NOT EXISTS public.schema_migrations (
    filename text PRIMARY KEY,
    checksum text NOT NULL,
    applied_at timestamptz NOT NULL DEFAULT now()
  );
  REVOKE ALL ON TABLE public.schema_migrations FROM PUBLIC;
  GRANT SELECT, INSERT ON TABLE public.schema_migrations TO learn_mcp_step_12_owner;

  -- A branch inherited from Step 05 already has these schemas and tables.
  FOR app_schema IN
    SELECT nspname FROM pg_namespace
    WHERE nspname IN ('sales', 'staging', 'sales_1nf', 'sales_2nf')
      AND nspowner <> 'learn_mcp_step_12_owner'::regrole
  LOOP
    EXECUTE format('ALTER SCHEMA %I OWNER TO learn_mcp_step_12_owner', app_schema.nspname);
  END LOOP;
  FOR app_table IN
    SELECT n.nspname, c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE (n.nspname, c.relname) IN (
      ('sales', 'customers'), ('sales', 'categories'), ('sales', 'products'),
      ('sales', 'orders'), ('sales', 'order_items'), ('staging', 'flat_sales'),
      ('sales', 'company_settings'), ('sales', 'company_playbook_settings'), ('sales', 'policy_documents'), ('sales', 'policy_passages'),
      ('sales_1nf', 'lines'), ('sales_2nf', 'orders'), ('sales_2nf', 'order_items')
    ) AND c.relkind = 'r' AND c.relowner <> 'learn_mcp_step_12_owner'::regrole
  LOOP
    EXECUTE format(
      'ALTER TABLE %I.%I OWNER TO learn_mcp_step_12_owner', app_table.nspname, app_table.relname
    );
  END LOOP;
END
$bootstrap$;


SET LOCAL ROLE learn_mcp_step_12_owner;

DO $step12_0$
DECLARE recorded text;
BEGIN
  SELECT checksum INTO recorded FROM public.schema_migrations WHERE filename = '013_order_imports.sql';
  IF recorded IS NULL THEN
CREATE TABLE sales.imports (
  org_id TEXT NOT NULL,
  import_id UUID NOT NULL,
  user_id TEXT NOT NULL,
  total_rows INTEGER NOT NULL CHECK (total_rows BETWEEN 1 AND 1000),
  state TEXT NOT NULL DEFAULT 'running' CHECK (state IN ('running', 'refused')),
  reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, import_id)
);
CREATE TABLE sales.import_rows (
  org_id TEXT NOT NULL,
  import_id UUID NOT NULL,
  row_number INTEGER NOT NULL CHECK (row_number > 0),
  state TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'done', 'failed')),
  reason TEXT,
  order_id INTEGER,
  PRIMARY KEY (org_id, import_id, row_number),
  FOREIGN KEY (org_id, import_id) REFERENCES sales.imports(org_id, import_id)
);
ALTER TABLE sales.imports ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales.imports FORCE ROW LEVEL SECURITY;
ALTER TABLE sales.import_rows ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales.import_rows FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON sales.imports FOR ALL TO PUBLIC
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));
CREATE POLICY tenant_isolation ON sales.import_rows FOR ALL TO PUBLIC
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));
REVOKE ALL ON sales.imports, sales.import_rows FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON sales.imports, sales.import_rows TO learn_mcp_step_12_connector;

    INSERT INTO public.schema_migrations (filename, checksum)
      VALUES ('013_order_imports.sql', 'd339a7bda346e1e9dfa5cffde759dea18487325b2e5f5103f1a5263abd009942');
  ELSIF recorded <> 'd339a7bda346e1e9dfa5cffde759dea18487325b2e5f5103f1a5263abd009942' THEN
    RAISE EXCEPTION 'Applied migration changed: 013_order_imports.sql';
  END IF;
END
$step12_0$;

DO $step12_1$
DECLARE recorded text;
BEGIN
  SELECT checksum INTO recorded FROM public.schema_migrations WHERE filename = '014_step_12_connector.sql';
  IF recorded IS NULL THEN
-- Renew grants on tables inherited from the Step 11 branch. Earlier ledgers
-- and migrations remain unchanged. These grants affect this branch only.
GRANT USAGE ON SCHEMA sales, staging TO learn_mcp_step_12_connector;
GRANT SELECT ON ALL TABLES IN SCHEMA sales, staging TO learn_mcp_step_12_connector;
GRANT INSERT ON sales.orders, sales.order_items TO learn_mcp_step_12_connector;
GRANT INSERT, UPDATE ON sales.company_settings, sales.company_playbook_settings,
  sales.imports, sales.import_rows TO learn_mcp_step_12_connector;
GRANT INSERT, UPDATE, DELETE ON sales.policy_documents, sales.policy_passages TO learn_mcp_step_12_connector;

    INSERT INTO public.schema_migrations (filename, checksum)
      VALUES ('014_step_12_connector.sql', '30ab796becab642b91458b03658bc0335e91e137f0f6f3cccbc4880034910084');
  ELSIF recorded <> '30ab796becab642b91458b03658bc0335e91e137f0f6f3cccbc4880034910084' THEN
    RAISE EXCEPTION 'Applied migration changed: 014_step_12_connector.sql';
  END IF;
END
$step12_1$;

DO $verify$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_class
    WHERE oid = 'sales.company_playbook_settings'::regclass
      AND relrowsecurity AND relforcerowsecurity
      AND relowner = 'learn_mcp_step_12_owner'::regrole) THEN
    RAISE EXCEPTION 'Playbook table must have forced RLS and the Step 12 owner.';
  END IF;
END
$verify$;

COMMIT;
