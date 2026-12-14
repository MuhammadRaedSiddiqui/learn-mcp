CREATE SCHEMA sales;
CREATE TABLE sales.customers (
  org_id text NOT NULL CHECK (btrim(org_id) <> ''),
  customer_id integer NOT NULL CHECK (customer_id > 0),
  name text NOT NULL CHECK (btrim(name) <> ''),
  email text NOT NULL CHECK (strpos(email, '@') > 1),
  city text NOT NULL CHECK (btrim(city) <> ''),
  PRIMARY KEY (org_id, customer_id),
  UNIQUE (org_id, email)
);
CREATE TABLE sales.categories (
  org_id text NOT NULL CHECK (btrim(org_id) <> ''),
  category_id integer NOT NULL CHECK (category_id > 0),
  name text NOT NULL CHECK (btrim(name) <> ''),
  PRIMARY KEY (org_id, category_id),
  UNIQUE (org_id, name)
);
CREATE TABLE sales.products (
  org_id text NOT NULL,
  product_id integer NOT NULL CHECK (product_id > 0),
  name text NOT NULL CHECK (btrim(name) <> ''),
  category_id integer NOT NULL,
  catalog_price numeric(12,2) NOT NULL CHECK (catalog_price >= 0),
  PRIMARY KEY (org_id, product_id),
  FOREIGN KEY (org_id, category_id) REFERENCES sales.categories (org_id, category_id)
);
CREATE TABLE sales.orders (
  org_id text NOT NULL,
  order_id integer NOT NULL CHECK (order_id > 0),
  customer_id integer NOT NULL,
  ordered_on date NOT NULL,
  PRIMARY KEY (org_id, order_id),
  FOREIGN KEY (org_id, customer_id) REFERENCES sales.customers (org_id, customer_id)
);
CREATE TABLE sales.order_items (
  org_id text NOT NULL,
  order_id integer NOT NULL,
  line_no integer NOT NULL CHECK (line_no > 0),
  product_id integer NOT NULL,
  quantity integer NOT NULL CHECK (quantity > 0),
  unit_price numeric(12,2) NOT NULL CHECK (unit_price >= 0),
  PRIMARY KEY (org_id, order_id, line_no),
  FOREIGN KEY (org_id, order_id) REFERENCES sales.orders (org_id, order_id),
  FOREIGN KEY (org_id, product_id) REFERENCES sales.products (org_id, product_id)
);

-- The latest sale supplies the current customer details when the import disagrees.
INSERT INTO sales.customers
SELECT DISTINCT ON (org_id, customer_id) org_id, customer_id, customer_name, customer_email, customer_city
FROM sales_2nf.orders
ORDER BY org_id, customer_id, ordered_on DESC, order_id DESC;

INSERT INTO sales.categories
SELECT DISTINCT org_id, category_id, category_name FROM sales_2nf.order_items;

INSERT INTO sales.products
SELECT DISTINCT ON (i.org_id, i.product_id) i.org_id, i.product_id, i.product_name, i.category_id, i.catalog_price
FROM sales_2nf.order_items i
JOIN sales_2nf.orders o USING (org_id, order_id)
ORDER BY i.org_id, i.product_id, o.ordered_on DESC, i.order_id DESC, i.line_no DESC;

INSERT INTO sales.orders
SELECT org_id, order_id, customer_id, ordered_on FROM sales_2nf.orders;

-- The sale price is a historical line fact, including any discount.
INSERT INTO sales.order_items
SELECT org_id, order_id, line_no, product_id, quantity, unit_price FROM sales_2nf.order_items;

DROP TABLE sales_2nf.order_items, sales_2nf.orders;
DROP SCHEMA sales_2nf;
