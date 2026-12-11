-- Runs only on the Step 10 branch; historical migration checksums stay intact.
GRANT USAGE ON SCHEMA sales, staging TO learn_mcp_step_10_connector;
GRANT SELECT ON ALL TABLES IN SCHEMA sales, staging TO learn_mcp_step_10_connector;
GRANT INSERT ON sales.orders, sales.order_items TO learn_mcp_step_10_connector;
GRANT INSERT, UPDATE ON sales.company_settings TO learn_mcp_step_10_connector;
GRANT SELECT, INSERT, UPDATE, DELETE ON sales.policy_documents, sales.policy_passages TO learn_mcp_step_10_connector;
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
