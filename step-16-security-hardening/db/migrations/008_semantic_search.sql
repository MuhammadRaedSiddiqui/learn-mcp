-- The migration runner installs this extension as the administrative login first.
CREATE EXTENSION IF NOT EXISTS vector;

GRANT USAGE ON SCHEMA sales, staging TO learn_mcp_step_08_connector;
GRANT SELECT ON sales.customers, sales.categories, sales.products,
  sales.orders, sales.order_items, staging.flat_sales, sales.company_settings
  TO learn_mcp_step_08_connector;
GRANT INSERT ON sales.orders, sales.order_items TO learn_mcp_step_08_connector;
GRANT INSERT, UPDATE ON sales.company_settings TO learn_mcp_step_08_connector;

CREATE TABLE sales.policy_documents (
  org_id text NOT NULL CHECK (btrim(org_id) <> ''),
  document_id text NOT NULL CHECK (document_id ~ '^[a-z0-9][a-z0-9_-]{0,79}$'),
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 160),
  embedding_model text NOT NULL CHECK (embedding_model IN ('@cf/baai/bge-m3', 'test-v1')),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, document_id)
);

CREATE TABLE sales.policy_passages (
  org_id text NOT NULL,
  document_id text NOT NULL,
  line integer NOT NULL CHECK (line > 0),
  content text NOT NULL CHECK (length(content) BETWEEN 1 AND 2000),
  embedding vector(1024) NOT NULL,
  PRIMARY KEY (org_id, document_id, line),
  FOREIGN KEY (org_id, document_id) REFERENCES sales.policy_documents (org_id, document_id) ON DELETE CASCADE
);

ALTER TABLE sales.policy_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales.policy_documents FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON sales.policy_documents FOR ALL TO PUBLIC
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));
ALTER TABLE sales.policy_passages ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales.policy_passages FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON sales.policy_passages FOR ALL TO PUBLIC
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));
REVOKE ALL ON sales.policy_documents, sales.policy_passages FROM PUBLIC;
REVOKE TRUNCATE ON sales.policy_documents, sales.policy_passages FROM CURRENT_USER;
GRANT SELECT, INSERT, UPDATE, DELETE ON sales.policy_documents, sales.policy_passages TO learn_mcp_step_08_connector;

ALTER TABLE sales.products ADD COLUMN description text NOT NULL DEFAULT 'A general supply item for a distributor or retailer.';
ALTER TABLE sales.products ADD COLUMN description_embedding vector(1024);
ALTER TABLE sales.products ADD COLUMN description_embedding_model text
  CHECK (description_embedding_model IN ('@cf/baai/bge-m3', 'test-v1'));
ALTER TABLE sales.products ADD CONSTRAINT description_vector_model_pair
  CHECK ((description_embedding IS NULL) = (description_embedding_model IS NULL));

-- The runner discovers existing tenant IDs as administrator, then updates each
-- company's descriptions as the non-bypass owner under forced RLS.
DO $descriptions$
DECLARE company text;
DECLARE previous_company text := current_setting('app.tenant_id', true);
BEGIN
  FOR company IN SELECT jsonb_array_elements_text(current_setting('app.migration_tenants')::jsonb) LOOP
    PERFORM set_config('app.tenant_id', company, true);
    UPDATE sales.products SET description = CASE name
      WHEN 'Thermal Labels' THEN 'Adhesive labels for printing shipping addresses with a thermal printer.'
      WHEN 'Mailer Box' THEN 'A cardboard box for protecting small orders during parcel delivery.'
      WHEN 'Paper Tape' THEN 'Paper packing tape for sealing cartons before shipment.'
      WHEN 'Steel Shelf' THEN 'A sturdy steel shelf for storing heavy stock in a warehouse.'
      WHEN 'Stacking Bin' THEN 'An open bin that stacks to organize small parts and loose inventory.'
      WHEN 'Drawer Divider' THEN 'An insert that separates a drawer into compartments for small supplies.'
      WHEN 'Barcode Scanner' THEN 'A handheld scanner for reading product barcodes at checkout or stock intake.'
      WHEN 'Bench Scale' THEN 'A tabletop scale for weighing parcels before dispatch.'
      WHEN 'Stockroom Shared product' THEN 'An insulated cold box for keeping vaccines cold during delivery.'
      WHEN 'Stockroom Enterprise product' THEN 'A refrigerated carrier for transporting temperature sensitive vaccines.'
      ELSE 'A general supply item for a distributor or retailer.' END
    WHERE org_id = company;
  END LOOP;
  PERFORM set_config('app.tenant_id', coalesce(previous_company, ''), true);
END
$descriptions$;

-- Revoke inherited earlier-step connector access on this isolated branch.
-- Those roles remain untouched on the earlier steps' branches.
DO $old_roles$
DECLARE old_role text;
BEGIN
  FOR old_role IN SELECT rolname FROM pg_roles
    WHERE rolname IN ('learn_mcp_step_06_connector', 'learn_mcp_step_07_connector') LOOP
    EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA sales, staging FROM %I', old_role);
    EXECUTE format('REVOKE USAGE ON SCHEMA sales, staging FROM %I', old_role);
  END LOOP;
END
$old_roles$;
