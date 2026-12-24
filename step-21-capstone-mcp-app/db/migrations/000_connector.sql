-- Run once as migration owner on each Step 21 branch. A name collision must fail.
-- Generate a throwaway value inside Postgres so no credential appears in source or results.
DO $setup$
BEGIN
  EXECUTE format('CREATE ROLE learn_mcp_step_21_connector NOLOGIN NOINHERIT PASSWORD %L',
    gen_random_uuid()::text || gen_random_uuid()::text);
END $setup$;
-- Reset the password in the Neon Console BEFORE applying 001_inventory.sql.
