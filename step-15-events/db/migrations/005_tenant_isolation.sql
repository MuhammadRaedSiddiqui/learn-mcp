REVOKE ALL ON SCHEMA sales, staging FROM PUBLIC;
GRANT USAGE ON SCHEMA sales, staging TO learn_mcp_step_06_connector;

CREATE INDEX orders_company_date_id ON sales.orders (org_id, ordered_on DESC, order_id DESC);
CREATE INDEX order_items_company_product_order ON sales.order_items (org_id, product_id, order_id);

DO $migration$
DECLARE
  business_table regclass;
BEGIN
  FOREACH business_table IN ARRAY ARRAY[
    'sales.customers'::regclass, 'sales.categories'::regclass, 'sales.products'::regclass,
    'sales.orders'::regclass, 'sales.order_items'::regclass, 'staging.flat_sales'::regclass
  ] LOOP
    EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', business_table);
    EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', business_table);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %s FOR ALL TO PUBLIC
        USING (org_id = current_setting(''app.tenant_id'', true))
        WITH CHECK (org_id = current_setting(''app.tenant_id'', true))',
      business_table
    );
    EXECUTE format('REVOKE ALL ON %s FROM PUBLIC', business_table);
    EXECUTE format('REVOKE TRUNCATE ON %s FROM %I', business_table, current_user);
    EXECUTE format('GRANT SELECT ON %s TO learn_mcp_step_06_connector', business_table);
  END LOOP;
END
$migration$;

GRANT INSERT ON sales.orders, sales.order_items TO learn_mcp_step_06_connector;

-- These schemas have no application routines today. New routines require explicit grants.
REVOKE EXECUTE ON ALL ROUTINES IN SCHEMA sales, staging FROM PUBLIC;
ALTER DEFAULT PRIVILEGES REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
