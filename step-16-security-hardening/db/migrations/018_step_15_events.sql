-- Additive takeover on the isolated Step 15 branch. Historical files stay unchanged.
DO $takeover$
DECLARE t record;
BEGIN
  FOR t IN SELECT n.nspname,c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname IN ('sales','staging') AND c.relkind='r'
  LOOP
    EXECUTE format('ALTER TABLE %I.%I OWNER TO learn_mcp_step_15_owner',t.nspname,t.relname);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='learn_mcp_step_14_connector') THEN
    REVOKE ALL ON ALL TABLES IN SCHEMA sales,staging FROM learn_mcp_step_14_connector;
    REVOKE ALL ON SCHEMA sales,staging FROM learn_mcp_step_14_connector;
  END IF;
END $takeover$;
GRANT USAGE ON SCHEMA sales,staging TO learn_mcp_step_15_connector;
GRANT SELECT ON ALL TABLES IN SCHEMA sales,staging TO learn_mcp_step_15_connector;
GRANT INSERT ON sales.orders,sales.order_items TO learn_mcp_step_15_connector;
GRANT INSERT,UPDATE ON sales.company_settings,sales.company_playbook_settings,
  sales.imports,sales.import_rows,sales.report_runs,sales.report_pages,sales.reports TO learn_mcp_step_15_connector;
GRANT INSERT,UPDATE,DELETE ON sales.policy_documents,sales.policy_passages TO learn_mcp_step_15_connector;

CREATE TABLE sales.event_settings (
  org_id text PRIMARY KEY,
  threshold_minor bigint NOT NULL DEFAULT 100000 CHECK(threshold_minor>0 AND threshold_minor<=9007199254740991)
);
CREATE TABLE sales.event_outbox (
  org_id text NOT NULL,
  event_id uuid NOT NULL,
  position bigint GENERATED ALWAYS AS IDENTITY,
  user_id text NOT NULL,
  request_id text NOT NULL,
  name text NOT NULL CHECK(name IN ('order.created','sales.threshold_reached')),
  data jsonb NOT NULL,
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  published_at timestamptz,
  attempts integer NOT NULL DEFAULT 0,
  PRIMARY KEY(org_id,event_id),
  UNIQUE(org_id,position)
);
CREATE INDEX event_outbox_pending ON sales.event_outbox(org_id,position) WHERE published_at IS NULL;
CREATE TABLE sales.event_threshold_months (
  org_id text NOT NULL,
  month text NOT NULL CHECK(month ~ '^\d{4}-\d{2}$'),
  event_id uuid NOT NULL,
  PRIMARY KEY(org_id,month),
  FOREIGN KEY(org_id,event_id) REFERENCES sales.event_outbox(org_id,event_id)
);
ALTER TABLE sales.event_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales.event_settings FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON sales.event_settings USING(org_id=current_setting('app.tenant_id',true)) WITH CHECK(org_id=current_setting('app.tenant_id',true));
ALTER TABLE sales.event_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales.event_outbox FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON sales.event_outbox USING(org_id=current_setting('app.tenant_id',true)) WITH CHECK(org_id=current_setting('app.tenant_id',true));
ALTER TABLE sales.event_threshold_months ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales.event_threshold_months FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON sales.event_threshold_months USING(org_id=current_setting('app.tenant_id',true)) WITH CHECK(org_id=current_setting('app.tenant_id',true));
GRANT SELECT,INSERT,UPDATE ON sales.event_settings,sales.event_outbox TO learn_mcp_step_15_connector;
GRANT SELECT,INSERT ON sales.event_threshold_months TO learn_mcp_step_15_connector;
GRANT USAGE ON SEQUENCE sales.event_outbox_position_seq TO learn_mcp_step_15_connector;
