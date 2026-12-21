-- An absent plan is Free. Versions survive cancellation and resubscription.
CREATE TABLE sales.billing_plans (
  org_id text PRIMARY KEY,
  plan text NOT NULL DEFAULT 'free' CHECK (plan IN ('free','pro','team')),
  subscription_id text,
  version integer NOT NULL DEFAULT 0,
  last_event bigint NOT NULL DEFAULT 0,
  terminated boolean NOT NULL DEFAULT false
);
CREATE TABLE sales.billing_sessions (
  org_id text NOT NULL,
  session_id text NOT NULL,
  expires_at timestamptz NOT NULL,
  plan text NOT NULL CHECK (plan IN ('pro','team')),
  subscription_id text,
  PRIMARY KEY (org_id, session_id),
  UNIQUE (org_id, subscription_id)
);
CREATE TABLE sales.billing_events (
  org_id text NOT NULL,
  event_id text NOT NULL,
  created bigint NOT NULL,
  PRIMARY KEY (org_id, event_id)
);
ALTER TABLE sales.report_runs ADD COLUMN billing_version integer NOT NULL DEFAULT 0;
ALTER TABLE sales.imports ADD COLUMN billing_version integer NOT NULL DEFAULT 0;

DO $billing$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['billing_plans','billing_sessions','billing_events'] LOOP
    EXECUTE format('ALTER TABLE sales.%I ENABLE ROW LEVEL SECURITY',t);
    EXECUTE format('ALTER TABLE sales.%I FORCE ROW LEVEL SECURITY',t);
    EXECUTE format('CREATE POLICY company ON sales.%I USING (org_id=current_setting(''app.tenant_id'',true)) WITH CHECK (org_id=current_setting(''app.tenant_id'',true))',t);
  END LOOP;
END $billing$;
GRANT SELECT, INSERT ON sales.billing_events,sales.billing_sessions,sales.billing_plans TO learn_mcp_step_20_connector;
GRANT UPDATE (subscription_id) ON sales.billing_sessions TO learn_mcp_step_20_connector;
GRANT UPDATE (plan,subscription_id,version,last_event,terminated) ON sales.billing_plans TO learn_mcp_step_20_connector;

-- Only the non-login owner executing this function can see the exact match
-- before tenant resolution. The connector cannot opt into this policy.
CREATE POLICY webhook_route ON sales.billing_sessions FOR SELECT TO learn_mcp_step_20_owner
  USING (session_id=current_setting('billing.lookup',true)
      OR subscription_id=current_setting('billing.lookup',true));
CREATE FUNCTION sales.billing_company(reference text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $route$
DECLARE company text;
BEGIN
  IF reference !~ '^(cs_test_|sub_)[A-Za-z0-9_]+$' THEN RETURN NULL; END IF;
  PERFORM set_config('billing.lookup', reference, true);
  SELECT (SELECT org_id FROM sales.billing_sessions
          WHERE session_id=reference OR subscription_id=reference) INTO company;
  RETURN company;
END $route$;
REVOKE ALL ON FUNCTION sales.billing_company(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION sales.billing_company(text) TO learn_mcp_step_20_connector;
