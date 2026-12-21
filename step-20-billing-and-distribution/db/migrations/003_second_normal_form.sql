CREATE SCHEMA sales_2nf;
CREATE TABLE sales_2nf.orders (
  org_id text NOT NULL,
  order_id integer NOT NULL,
  ordered_on date NOT NULL,
  customer_id integer NOT NULL,
  customer_name text NOT NULL,
  customer_email text NOT NULL,
  customer_city text NOT NULL,
  PRIMARY KEY (org_id, order_id)
);
CREATE TABLE sales_2nf.order_items (
  org_id text NOT NULL,
  order_id integer NOT NULL,
  line_no integer NOT NULL,
  product_id integer NOT NULL,
  product_name text NOT NULL,
  category_id integer NOT NULL,
  category_name text NOT NULL,
  catalog_price numeric(12,2) NOT NULL,
  unit_price numeric(12,2) NOT NULL,
  quantity integer NOT NULL,
  PRIMARY KEY (org_id, order_id, line_no),
  FOREIGN KEY (org_id, order_id) REFERENCES sales_2nf.orders (org_id, order_id)
);
INSERT INTO sales_2nf.orders
SELECT DISTINCT org_id, order_id, ordered_on, customer_id, customer_name, customer_email, customer_city
FROM sales_1nf.lines;
INSERT INTO sales_2nf.order_items
SELECT org_id, order_id, line_no, product_id, product_name, category_id, category_name,
  catalog_price, unit_price, quantity
FROM sales_1nf.lines;
DROP TABLE sales_1nf.lines;
DROP SCHEMA sales_1nf;
