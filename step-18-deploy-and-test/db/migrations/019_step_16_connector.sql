-- Additive takeover on the isolated Step 16 branch. Historical files stay unchanged.
DO $takeover$
DECLARE t record;
BEGIN
  FOR t IN SELECT n.nspname,c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname IN ('sales','staging') AND c.relkind='r'
  LOOP
    EXECUTE format('ALTER TABLE %I.%I OWNER TO learn_mcp_step_16_owner',t.nspname,t.relname);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='learn_mcp_step_15_connector') THEN
    REVOKE ALL ON ALL TABLES IN SCHEMA sales,staging FROM learn_mcp_step_15_connector;
    REVOKE ALL ON SCHEMA sales,staging FROM learn_mcp_step_15_connector;
  END IF;
END $takeover$;
GRANT USAGE ON SCHEMA sales,staging TO learn_mcp_step_16_connector;
GRANT SELECT ON ALL TABLES IN SCHEMA sales,staging TO learn_mcp_step_16_connector;
GRANT INSERT ON sales.orders,sales.order_items TO learn_mcp_step_16_connector;
GRANT INSERT,UPDATE ON sales.company_settings,sales.company_playbook_settings,
  sales.imports,sales.import_rows,sales.report_runs,sales.report_pages,sales.reports TO learn_mcp_step_16_connector;
GRANT INSERT,UPDATE,DELETE ON sales.policy_documents,sales.policy_passages TO learn_mcp_step_16_connector;


GRANT SELECT,INSERT,UPDATE ON sales.event_settings,sales.event_outbox TO learn_mcp_step_16_connector;
GRANT SELECT,INSERT ON sales.event_threshold_months TO learn_mcp_step_16_connector;
GRANT USAGE ON SEQUENCE sales.event_outbox_position_seq TO learn_mcp_step_16_connector;
