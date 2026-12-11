CREATE TABLE tenants (
  org_id TEXT PRIMARY KEY NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  tier TEXT NOT NULL,
  database_binding TEXT NOT NULL,
  CHECK ((tier = 'shared' AND database_binding = 'HYPERDRIVE')
      OR (tier = 'enterprise' AND database_binding = 'HYPERDRIVE_ENTERPRISE'))
);

CREATE UNIQUE INDEX one_enterprise_database ON tenants(database_binding) WHERE tier = 'enterprise';

INSERT INTO tenants (org_id, tier, database_binding)
SELECT id, 'shared', 'HYPERDRIVE' FROM organization;

CREATE TRIGGER route_new_company AFTER INSERT ON organization
BEGIN
  INSERT INTO tenants (org_id, tier, database_binding) VALUES (NEW.id, 'shared', 'HYPERDRIVE');
END;
