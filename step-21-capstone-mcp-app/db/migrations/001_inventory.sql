-- Apply once per Step 21 branch as the migration owner. Fail on name collisions.
BEGIN;
CREATE SCHEMA inventory;
REVOKE ALL ON SCHEMA inventory FROM PUBLIC;
-- Require the fresh, disabled role from 000_connector.sql. Reset its password first.
DO $check$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_roles r WHERE rolname = 'learn_mcp_step_21_connector'
      AND NOT (rolcanlogin OR rolinherit OR rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole OR rolreplication)
      AND NOT EXISTS (SELECT 1 FROM pg_auth_members WHERE member=r.oid)
  ) THEN
    RAISE EXCEPTION 'Expected a disabled restricted Step 21 connector. Verify role setup.';
  END IF;
END $check$;
CREATE TABLE inventory.company_settings (
  org_id text PRIMARY KEY CHECK (org_id <> ''),
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  default_threshold integer NOT NULL CHECK (default_threshold >= 0)
);
CREATE TABLE inventory.products (
  org_id text REFERENCES inventory.company_settings(org_id),
  product_id text, sku text NOT NULL, name text NOT NULL, unit text NOT NULL,
  threshold integer CHECK (threshold >= 0),
  PRIMARY KEY (org_id, product_id), UNIQUE (org_id, sku)
);
CREATE TABLE inventory.suppliers (
  org_id text REFERENCES inventory.company_settings(org_id),
  supplier_id text, name text NOT NULL, contact text NOT NULL,
  terms text NOT NULL, notes text NOT NULL DEFAULT '',
  PRIMARY KEY (org_id, supplier_id)
);
CREATE TABLE inventory.supplier_products (
  org_id text, supplier_id text, product_id text,
  cost_minor integer NOT NULL CHECK (cost_minor >= 0),
  PRIMARY KEY (org_id, supplier_id, product_id),
  FOREIGN KEY (org_id, supplier_id) REFERENCES inventory.suppliers,
  FOREIGN KEY (org_id, product_id) REFERENCES inventory.products
);
CREATE TABLE inventory.purchase_orders (
  org_id text, order_id uuid DEFAULT gen_random_uuid(), supplier_id text NOT NULL,
  created_by text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  notes text NOT NULL DEFAULT '', submission_key text NOT NULL, request_hash text NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','received','cancelled')),
  closed_by text, closed_at timestamptz,
  CHECK ((status='open' AND closed_at IS NULL AND closed_by IS NULL) OR
         (status<>'open' AND closed_at IS NOT NULL AND closed_by IS NOT NULL)),
  PRIMARY KEY (org_id, order_id), UNIQUE (org_id, submission_key),
  FOREIGN KEY (org_id, supplier_id) REFERENCES inventory.suppliers
);
CREATE INDEX purchase_history ON inventory.purchase_orders(org_id, created_at DESC, order_id);
CREATE TABLE inventory.purchase_order_lines (
  org_id text, order_id uuid, product_id text,
  quantity integer NOT NULL CHECK (quantity > 0),
  cost_minor integer NOT NULL CHECK (cost_minor >= 0),
  PRIMARY KEY (org_id, order_id, product_id),
  FOREIGN KEY (org_id, order_id) REFERENCES inventory.purchase_orders,
  FOREIGN KEY (org_id, product_id) REFERENCES inventory.products
);
CREATE TABLE inventory.stock_movements (
  org_id text, movement_id uuid DEFAULT gen_random_uuid(), product_id text NOT NULL,
  delta integer NOT NULL CHECK (delta <> 0), reason text NOT NULL,
  actor text NOT NULL, occurred_at timestamptz NOT NULL DEFAULT now(),
  retry_key text NOT NULL, order_id uuid,
  CHECK (order_id IS NULL OR delta > 0),
  PRIMARY KEY (org_id, movement_id), UNIQUE (org_id, retry_key),
  UNIQUE (org_id, order_id, product_id),
  FOREIGN KEY (org_id, product_id) REFERENCES inventory.products,
  FOREIGN KEY (org_id, order_id, product_id) REFERENCES inventory.purchase_order_lines
);
CREATE INDEX movement_history ON inventory.stock_movements(org_id, product_id);
DO $policies$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['company_settings','products','suppliers','supplier_products',
    'purchase_orders','purchase_order_lines','stock_movements']
  LOOP
    EXECUTE format('ALTER TABLE inventory.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE inventory.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY company ON inventory.%I
      USING (org_id = nullif(current_setting(''app.tenant_id'', true), ''''))
      WITH CHECK (org_id = nullif(current_setting(''app.tenant_id'', true), ''''))', t);
  END LOOP;
END $policies$;
GRANT USAGE ON SCHEMA inventory TO learn_mcp_step_21_connector;
GRANT SELECT ON ALL TABLES IN SCHEMA inventory TO learn_mcp_step_21_connector;
GRANT INSERT ON inventory.purchase_orders, inventory.purchase_order_lines,
  inventory.stock_movements TO learn_mcp_step_21_connector;
GRANT UPDATE (status, closed_by, closed_at) ON inventory.purchase_orders TO learn_mcp_step_21_connector;
ALTER ROLE learn_mcp_step_21_connector LOGIN;
COMMIT;
