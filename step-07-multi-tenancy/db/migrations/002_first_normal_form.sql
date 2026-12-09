CREATE SCHEMA sales_1nf;
CREATE TABLE sales_1nf.lines (
  org_id text NOT NULL,
  order_id integer NOT NULL,
  line_no integer NOT NULL,
  ordered_on date NOT NULL,
  customer_id integer NOT NULL,
  customer_name text NOT NULL,
  customer_email text NOT NULL,
  customer_city text NOT NULL,
  product_id integer NOT NULL,
  product_name text NOT NULL,
  category_id integer NOT NULL,
  category_name text NOT NULL,
  catalog_price numeric(12,2) NOT NULL,
  unit_price numeric(12,2) NOT NULL,
  quantity integer NOT NULL,
  PRIMARY KEY (org_id, order_id, line_no)
);

INSERT INTO sales_1nf.lines
SELECT f.org_id, f.order_id,
  row_number() OVER (PARTITION BY f.org_id, f.order_id ORDER BY f.source_line, p.position),
  f.ordered_on, f.customer_id, f.customer_name, f.customer_email, f.customer_city,
  p.product_id::integer, p.product_name, p.category_id::integer, p.category_name,
  p.catalog_price::numeric, p.unit_price::numeric, f.quantity
FROM staging.flat_sales f
CROSS JOIN LATERAL unnest(
  string_to_array(f.product_ids, '|'), string_to_array(f.product_names, '|'),
  string_to_array(f.category_ids, '|'), string_to_array(f.category_names, '|'),
  string_to_array(f.catalog_prices, '|'), string_to_array(f.unit_prices, '|')
) WITH ORDINALITY AS p(product_id, product_name, category_id, category_name, catalog_price, unit_price, position);
