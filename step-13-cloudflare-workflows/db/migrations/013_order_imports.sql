CREATE TABLE sales.imports (
  org_id TEXT NOT NULL,
  import_id UUID NOT NULL,
  user_id TEXT NOT NULL,
  total_rows INTEGER NOT NULL CHECK (total_rows BETWEEN 1 AND 1000),
  state TEXT NOT NULL DEFAULT 'running' CHECK (state IN ('running', 'refused')),
  reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, import_id)
);
CREATE TABLE sales.import_rows (
  org_id TEXT NOT NULL,
  import_id UUID NOT NULL,
  row_number INTEGER NOT NULL CHECK (row_number > 0),
  state TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'done', 'failed')),
  reason TEXT,
  order_id INTEGER,
  PRIMARY KEY (org_id, import_id, row_number),
  FOREIGN KEY (org_id, import_id) REFERENCES sales.imports(org_id, import_id)
);
ALTER TABLE sales.imports ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales.imports FORCE ROW LEVEL SECURITY;
ALTER TABLE sales.import_rows ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales.import_rows FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON sales.imports FOR ALL TO PUBLIC
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));
CREATE POLICY tenant_isolation ON sales.import_rows FOR ALL TO PUBLIC
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));
REVOKE ALL ON sales.imports, sales.import_rows FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON sales.imports, sales.import_rows TO learn_mcp_step_12_connector;
