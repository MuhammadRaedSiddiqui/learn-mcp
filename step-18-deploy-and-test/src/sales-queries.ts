// The tool can select a key in this map. All SQL fragments are authored here.
export const questions = {
  monthly_revenue: {
    metric: "Revenue by month (sale currency)",
    sql: `SELECT to_char(ordered_on, 'YYYY-MM') AS label, round(sum(quantity * unit_price), 2)::text AS value
      FROM lines GROUP BY 1 ORDER BY 1 LIMIT $4`,
  },
  top_products: {
    metric: "Units sold by product",
    sql: `SELECT product_name AS label, sum(quantity)::text AS value FROM lines
      GROUP BY product_id, product_name ORDER BY sum(quantity) DESC, product_id, product_name LIMIT $4`,
  },
  best_customers: {
    metric: "Revenue by customer (sale currency)",
    sql: `SELECT customer_name AS label, round(sum(quantity * unit_price), 2)::text AS value FROM lines
      GROUP BY customer_id, customer_name ORDER BY sum(quantity * unit_price) DESC, customer_id, customer_name LIMIT $4`,
  },
  revenue_by_category: {
    metric: "Revenue by category (sale currency)",
    sql: `SELECT category_name AS label, round(sum(quantity * unit_price), 2)::text AS value FROM lines
      GROUP BY category_id, category_name ORDER BY sum(quantity * unit_price) DESC, category_id, category_name LIMIT $4`,
  },
  revenue_by_city: {
    metric: "Revenue by customer city (sale currency)",
    sql: `SELECT city AS label, round(sum(quantity * unit_price), 2)::text AS value FROM lines
      GROUP BY city ORDER BY sum(quantity * unit_price) DESC, city LIMIT $4`,
  },
  sales_summary: {
    metric: "Total revenue (sale currency)",
    sql: `SELECT 'total' AS label, round(coalesce(sum(quantity * unit_price), 0), 2)::text AS value FROM lines LIMIT $4`,
  },
  busiest_days: {
    metric: "Distinct orders by day",
    sql: `SELECT to_char(ordered_on, 'YYYY-MM-DD') AS label, count(DISTINCT order_id)::text AS value FROM lines
      GROUP BY ordered_on ORDER BY count(DISTINCT order_id) DESC, ordered_on LIMIT $4`,
  },
  monthly_order_count: {
    metric: "Distinct orders by month",
    sql: `SELECT to_char(ordered_on, 'YYYY-MM') AS label, count(DISTINCT order_id)::text AS value FROM lines
      GROUP BY 1 ORDER BY 1 LIMIT $4`,
  },
  average_order_value: {
    metric: "Average order value (sale currency)",
    sql: `SELECT 'average' AS label, round(sum(quantity * unit_price) / nullif(count(DISTINCT order_id), 0), 2)::text AS value
      FROM lines LIMIT $4`,
  },
  repeat_customers: {
    metric: "Distinct orders per customer with at least two orders",
    sql: `SELECT customer_name AS label, count(DISTINCT order_id)::text AS value FROM lines
      GROUP BY customer_id, customer_name HAVING count(DISTINCT order_id) > 1
      ORDER BY count(DISTINCT order_id) DESC, customer_id, customer_name LIMIT $4`,
  },
};

const normalized = `SELECT o.order_id, o.ordered_on, c.customer_id, c.name AS customer_name, c.city,
    p.product_id, p.name AS product_name, k.category_id, k.name AS category_name,
    i.quantity, i.unit_price
  FROM sales.orders o
  JOIN sales.customers c USING (org_id, customer_id)
  JOIN sales.order_items i USING (org_id, order_id)
  JOIN sales.products p USING (org_id, product_id)
  JOIN sales.categories k USING (org_id, category_id)
  WHERE o.org_id = $1 AND ($2::date IS NULL OR o.ordered_on >= $2)
    AND ($3::date IS NULL OR o.ordered_on <= $3)`;

const flat = `SELECT f.order_id, f.ordered_on, f.customer_id, f.customer_name, f.customer_city AS city,
    p.product_id::integer, p.product_name, p.category_id::integer, p.category_name,
    f.quantity, p.unit_price::numeric
  FROM staging.flat_sales f
  CROSS JOIN LATERAL unnest(
    string_to_array(f.product_ids, '|'), string_to_array(f.product_names, '|'),
    string_to_array(f.category_ids, '|'), string_to_array(f.category_names, '|'),
    string_to_array(f.unit_prices, '|')
  ) AS p(product_id, product_name, category_id, category_name, unit_price)
  WHERE f.org_id = $1 AND ($2::date IS NULL OR f.ordered_on >= $2)
    AND ($3::date IS NULL OR f.ordered_on <= $3)`;

const productRevenue = `SELECT product_name AS label, round(sum(quantity * unit_price), 2)::text AS value
  FROM lines GROUP BY product_id, product_name ORDER BY sum(quantity * unit_price) DESC, product_id LIMIT $4`;

export function questionSql(question: keyof typeof questions | "product_revenue", design: "flat" | "normalized") {
  const aggregate = question === "product_revenue" ? productRevenue : questions[question].sql;
  return `WITH lines AS (${design === "flat" ? flat : normalized}) ${aggregate}`;
}

export const listOrdersSql = `
  SELECT o.order_id AS "orderId", to_char(o.ordered_on, 'YYYY-MM-DD') AS "orderedOn",
    o.customer_id AS "customerId", left(c.name, 120) AS customer
  FROM sales.orders o JOIN sales.customers c USING (org_id, customer_id)
  WHERE o.org_id = $1
    AND ($2::date IS NULL OR o.ordered_on >= $2)
    AND ($3::date IS NULL OR o.ordered_on <= $3)
    AND ($4::integer IS NULL OR o.customer_id = $4)
    AND ($5::integer IS NULL OR EXISTS (
      SELECT 1 FROM sales.order_items i
      WHERE i.org_id = $1 AND i.order_id = o.order_id AND i.product_id = $5
    ))
    AND ($6::date IS NULL OR (o.ordered_on, o.order_id) < ($6, $7::integer))
  ORDER BY o.ordered_on DESC, o.order_id DESC
  LIMIT $8`;

export const customerExistsSql = `SELECT 1 FROM sales.customers WHERE org_id = $1 AND customer_id = $2`;

// The tenant lock in createOrder serializes this per-company ID allocation.
export const insertOrderSql = `
  INSERT INTO sales.orders (org_id, order_id, customer_id, ordered_on)
  SELECT $1, coalesce(max(order_id), 0) + 1, $2, $3::date
  FROM sales.orders WHERE org_id = $1
  RETURNING order_id AS "orderId"`;

export const insertOrderItemsSql = `
  INSERT INTO sales.order_items (org_id, order_id, line_no, product_id, quantity, unit_price)
  SELECT $1, $2, items.line_no::integer, p.product_id, items.quantity, p.catalog_price
  FROM unnest($3::integer[], $4::integer[]) WITH ORDINALITY AS items(product_id, quantity, line_no)
  JOIN sales.products p ON p.product_id = items.product_id
  WHERE p.org_id = $1`;

export const anomaliesSql = `WITH imported AS (
    SELECT * FROM staging.flat_sales WHERE org_id = $1
      AND ($2::date IS NULL OR ordered_on >= $2)
      AND ($3::date IS NULL OR ordered_on <= $3)
  ), cities AS (
    SELECT customer_id FROM imported GROUP BY customer_id HAVING count(DISTINCT customer_city) > 1
  )
  SELECT (SELECT count(*)::integer FROM cities) AS "customersWithConflictingCities",
    (SELECT count(*)::integer FROM imported WHERE strpos(product_ids, '|') > 0) AS "linesWithMultipleProducts"`;

// Shared schema metadata contains no company rows. Filter to the five sales tables.
export const schemaSql = `
  SELECT c.relname AS name,
    (SELECT json_agg(a.attname ORDER BY a.attnum) FROM pg_attribute a
     WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped) AS columns,
    (SELECT json_agg(a.attname ORDER BY k.position)
     FROM pg_constraint p
     CROSS JOIN LATERAL unnest(p.conkey) WITH ORDINALITY k(attnum, position)
     JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = k.attnum
     WHERE p.conrelid = c.oid AND p.contype = 'p') AS "primaryKey",
    coalesce((SELECT json_agg(json_build_object(
       'columns', (SELECT json_agg(a.attname ORDER BY k.position)
         FROM unnest(f.conkey) WITH ORDINALITY k(attnum, position)
         JOIN pg_attribute a ON a.attrelid = f.conrelid AND a.attnum = k.attnum),
       'table', target.relname,
       'references', (SELECT json_agg(a.attname ORDER BY k.position)
         FROM unnest(f.confkey) WITH ORDINALITY k(attnum, position)
         JOIN pg_attribute a ON a.attrelid = f.confrelid AND a.attnum = k.attnum)
     ) ORDER BY target.relname)
     FROM pg_constraint f JOIN pg_class target ON target.oid = f.confrelid
     WHERE f.conrelid = c.oid AND f.contype = 'f'), '[]'::json) AS "foreignKeys"
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'sales' AND c.relkind = 'r'
    AND c.relname IN ('customers', 'categories', 'products', 'orders', 'order_items')
  ORDER BY c.relname`;
