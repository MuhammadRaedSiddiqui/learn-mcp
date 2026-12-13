CREATE TABLE sales.company_settings (
  org_id TEXT PRIMARY KEY,
  currency TEXT NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  fiscal_year_start INTEGER NOT NULL CHECK (fiscal_year_start BETWEEN 1 AND 12),
  sales_threshold NUMERIC(12, 2) NOT NULL CHECK (sales_threshold >= 0)
);

ALTER TABLE sales.company_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales.company_settings FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON sales.company_settings FOR ALL TO PUBLIC
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));
REVOKE TRUNCATE ON sales.company_settings FROM CURRENT_USER;
GRANT SELECT, INSERT, UPDATE ON sales.company_settings TO learn_mcp_step_07_connector;
