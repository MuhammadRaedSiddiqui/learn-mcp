ALTER TABLE sales.event_outbox ADD COLUMN refused_reason text;
GRANT USAGE ON SCHEMA sales TO learn_mcp_step_16_outbox;
GRANT SELECT ON sales.event_outbox TO learn_mcp_step_16_outbox;
GRANT UPDATE (published_at, attempts, refused_reason) ON sales.event_outbox TO learn_mcp_step_16_outbox;
