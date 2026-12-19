-- Step 14 takes over a branch whose business grants still name the Step 13
-- connector. 001-015 stay byte-identical (015 stays recorded in the ledger),
-- so this takeover is a new file: drop the old role's grants where it exists
-- and grant everything the server needs to the Step 14 connector.
DO $step_14_takeover$
DECLARE old_role record;
BEGIN
  FOR old_role IN
    SELECT rolname FROM pg_roles WHERE rolname IN ('learn_mcp_step_13_connector')
  LOOP
    EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA sales, staging FROM %I', old_role.rolname);
    EXECUTE format('REVOKE ALL ON SCHEMA sales, staging FROM %I', old_role.rolname);
  END LOOP;
END
$step_14_takeover$;
GRANT USAGE ON SCHEMA sales, staging TO learn_mcp_step_14_connector;
GRANT SELECT ON sales.customers, sales.categories, sales.products,
  sales.orders, sales.order_items, sales.company_settings,
  sales.company_playbook_settings, sales.policy_documents, sales.policy_passages,
  sales.imports, sales.import_rows, sales.report_runs, sales.report_pages,
  sales.reports, staging.flat_sales TO learn_mcp_step_14_connector;
GRANT INSERT ON sales.orders, sales.order_items TO learn_mcp_step_14_connector;
GRANT INSERT, UPDATE ON sales.company_settings, sales.company_playbook_settings,
  sales.imports, sales.import_rows TO learn_mcp_step_14_connector;
GRANT SELECT, INSERT, UPDATE, DELETE ON sales.policy_documents, sales.policy_passages TO learn_mcp_step_14_connector;
GRANT SELECT, INSERT, UPDATE ON sales.report_runs, sales.report_pages, sales.reports TO learn_mcp_step_14_connector;
