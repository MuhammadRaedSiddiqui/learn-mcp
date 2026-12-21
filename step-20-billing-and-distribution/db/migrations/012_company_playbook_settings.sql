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
  TO learn_mcp_step_10_connector;
