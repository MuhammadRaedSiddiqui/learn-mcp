-- Renew grants on tables inherited from the Step 11 branch. Earlier ledgers
-- and migrations remain unchanged. These grants affect this branch only.
GRANT USAGE ON SCHEMA sales, staging TO learn_mcp_step_12_connector;
GRANT SELECT ON ALL TABLES IN SCHEMA sales, staging TO learn_mcp_step_12_connector;
GRANT INSERT ON sales.orders, sales.order_items TO learn_mcp_step_12_connector;
GRANT INSERT, UPDATE ON sales.company_settings, sales.company_playbook_settings,
  sales.imports, sales.import_rows TO learn_mcp_step_12_connector;
GRANT INSERT, UPDATE, DELETE ON sales.policy_documents, sales.policy_passages TO learn_mcp_step_12_connector;
