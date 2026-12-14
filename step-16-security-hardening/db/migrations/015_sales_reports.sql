CREATE TABLE sales.report_runs (
  org_id TEXT NOT NULL,
  run_id UUID NOT NULL,
  user_id TEXT NOT NULL,
  year INTEGER NOT NULL CHECK (year BETWEEN 1900 AND 9998),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN
    ('pending','running','waiting','publishing','done','expired','refused','failed')),
  current_step TEXT NOT NULL DEFAULT 'start',
  reason TEXT,
  approver_user_id TEXT,
  upper_order_id INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ,
  PRIMARY KEY (org_id, run_id)
);
CREATE TABLE sales.report_pages (
  org_id TEXT NOT NULL,
  run_id UUID NOT NULL,
  page INTEGER NOT NULL CHECK (page BETWEEN 0 AND 899),
  partial JSONB NOT NULL,
  PRIMARY KEY (org_id, run_id, page),
  FOREIGN KEY (org_id, run_id) REFERENCES sales.report_runs(org_id, run_id)
);
CREATE TABLE sales.reports (
  org_id TEXT NOT NULL,
  run_id UUID NOT NULL,
  user_id TEXT NOT NULL,
  year INTEGER NOT NULL,
  totals JSONB NOT NULL,
  summary JSONB NOT NULL,
  published_at TIMESTAMPTZ,
  published_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, run_id),
  FOREIGN KEY (org_id, run_id) REFERENCES sales.report_runs(org_id, run_id)
);
DO $rls$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['report_runs','report_pages','reports'] LOOP
    EXECUTE format('ALTER TABLE sales.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE sales.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON sales.%I FOR ALL TO PUBLIC
      USING (org_id = current_setting(''app.tenant_id'', true))
      WITH CHECK (org_id = current_setting(''app.tenant_id'', true))', t);
    EXECUTE format('REVOKE ALL ON sales.%I FROM PUBLIC', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON sales.%I TO learn_mcp_step_13_connector', t);
  END LOOP;
END
$rls$;
