-- A Neon administrative login may carry BYPASSRLS. Use it only to provision
-- the database and to assume a dedicated owner that is subject to forced RLS.
DO $bootstrap$
DECLARE
  app_schema record;
  app_table record;
BEGIN
  EXECUTE format('GRANT CREATE ON DATABASE %I TO learn_mcp_step_16_owner', current_database());
  EXECUTE format('REVOKE TEMPORARY, CREATE ON DATABASE %I FROM PUBLIC', current_database());

  REVOKE CREATE ON SCHEMA public FROM PUBLIC;
  CREATE TABLE IF NOT EXISTS public.schema_migrations (
    filename text PRIMARY KEY,
    checksum text NOT NULL,
    applied_at timestamptz NOT NULL DEFAULT now()
  );
  REVOKE ALL ON TABLE public.schema_migrations FROM PUBLIC;
  GRANT SELECT, INSERT ON TABLE public.schema_migrations TO learn_mcp_step_16_owner;

  -- A branch inherited from Step 05 already has these schemas and tables.
  FOR app_schema IN
    SELECT nspname FROM pg_namespace
    WHERE nspname IN ('sales', 'staging', 'sales_1nf', 'sales_2nf')
      AND nspowner <> 'learn_mcp_step_16_owner'::regrole
  LOOP
    EXECUTE format('ALTER SCHEMA %I OWNER TO learn_mcp_step_16_owner', app_schema.nspname);
  END LOOP;
  FOR app_table IN
    SELECT n.nspname, c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE (n.nspname, c.relname) IN (
      ('sales', 'customers'), ('sales', 'categories'), ('sales', 'products'),
      ('sales', 'orders'), ('sales', 'order_items'), ('staging', 'flat_sales'),
      ('sales', 'company_settings'), ('sales', 'company_playbook_settings'), ('sales', 'policy_documents'), ('sales', 'policy_passages'),
      ('sales','event_settings'),('sales','event_outbox'),('sales','event_threshold_months'),
      ('sales','imports'),('sales','import_rows'),('sales','report_runs'),('sales','report_pages'),('sales','reports'),
      ('sales_1nf', 'lines'), ('sales_2nf', 'orders'), ('sales_2nf', 'order_items')
    ) AND c.relkind = 'r' AND c.relowner <> 'learn_mcp_step_16_owner'::regrole
  LOOP
    EXECUTE format(
      'ALTER TABLE %I.%I OWNER TO learn_mcp_step_16_owner', app_table.nspname, app_table.relname
    );
  END LOOP;
END
$bootstrap$;
