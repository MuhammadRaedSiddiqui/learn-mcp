-- Run against the demo data. The transaction rolls back every example.
BEGIN;

-- Update: changing one line leaves conflicting copies of the same city.
UPDATE staging.flat_sales SET customer_city = 'Multan'
WHERE org_id = 'demo' AND order_id = 1 AND source_line = 1;
SELECT customer_id, array_agg(DISTINCT customer_city) AS cities
FROM staging.flat_sales WHERE org_id = 'demo' AND customer_id = 1 GROUP BY customer_id;

-- Insert: a customer without a sale has nowhere to go. Catch the expected error so the examples continue.
DO $
BEGIN
  INSERT INTO staging.flat_sales (org_id, customer_id, customer_name, customer_email, customer_city)
  VALUES ('demo', 50, 'Rida Ahmed', 'rida@example.test', 'Lahore');
EXCEPTION WHEN not_null_violation THEN
  RAISE NOTICE 'A customer alone cannot be inserted: an order line is required.';
END
$;

-- Delete: consider the two rows for the first sale a standalone import.
-- Deleting that sale also removes the only customer record in that import.
DELETE FROM staging.flat_sales WHERE org_id = 'demo' AND order_id <> 1;
DELETE FROM staging.flat_sales WHERE org_id = 'demo' AND order_id = 1;
SELECT count(*) AS customer_copies FROM staging.flat_sales WHERE org_id = 'demo' AND customer_id = 1;

ROLLBACK;
