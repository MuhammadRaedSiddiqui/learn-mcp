-- A branch from Step 06 may already have recorded migration 005.
GRANT USAGE ON SCHEMA sales, staging TO learn_mcp_step_07_connector;
GRANT SELECT ON sales.customers, sales.categories, sales.products,
  sales.orders, sales.order_items, staging.flat_sales TO learn_mcp_step_07_connector;
GRANT INSERT ON sales.orders, sales.order_items TO learn_mcp_step_07_connector;
