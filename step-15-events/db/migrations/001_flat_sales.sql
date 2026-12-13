CREATE SCHEMA staging;
CREATE TABLE staging.flat_sales (
  org_id text NOT NULL,
  order_id integer NOT NULL CHECK (order_id > 0),
  source_line integer NOT NULL CHECK (source_line > 0),
  ordered_on date NOT NULL,
  customer_id integer NOT NULL,
  customer_name text NOT NULL,
  customer_email text NOT NULL,
  customer_city text NOT NULL,
  product_ids text NOT NULL,
  product_names text NOT NULL,
  category_ids text NOT NULL,
  category_names text NOT NULL,
  catalog_prices text NOT NULL,
  unit_prices text NOT NULL,
  quantity integer NOT NULL CHECK (quantity > 0),
  PRIMARY KEY (org_id, order_id, source_line)
);

WITH customers(id, full_name, city) AS (
  VALUES (1, 'Amara Shah', 'Karachi'), (2, 'Zain Mir', 'Islamabad'),
    (3, 'Noor Hussain', 'Lahore'), (4, 'Sara Ali', 'Karachi'),
    (5, 'Hassan Khan', 'Peshawar'), (6, 'Mina Ahmed', 'Lahore'),
    (7, 'Hira Raza', 'Islamabad'), (8, 'Daniyal Malik', 'Multan'),
    (9, 'Ayla Butt', 'Lahore'), (10, 'Omar Sheikh', 'Quetta'),
    (11, 'Nadia Qureshi', 'Hyderabad'), (12, 'Bilal Iqbal', 'Karachi')
), catalog(id, name, category_id, category, price) AS (
  VALUES (1, 'Thermal Labels', 1, 'Packing', 9.50),
    (2, 'Mailer Box', 1, 'Packing', 12.00),
    (3, 'Paper Tape', 1, 'Packing', 6.25),
    (4, 'Steel Shelf', 2, 'Storage', 145.00),
    (5, 'Stacking Bin', 2, 'Storage', 18.40),
    (6, 'Drawer Divider', 2, 'Storage', 8.75),
    (7, 'Barcode Scanner', 3, 'Equipment', 105.00),
    (8, 'Bench Scale', 3, 'Equipment', 75.00)
)
INSERT INTO staging.flat_sales
SELECT 'demo', order_id, source_line, DATE '2025-01-01' + ((order_id - 1) * 364 / 199),
  c.id, c.full_name, lower(replace(c.full_name, ' ', '.')) || '@example.test',
  CASE WHEN c.id = 1 AND order_id < 100 THEN 'Lahore' ELSE c.city END,
  products.ids, products.names, products.category_ids, products.category_names,
  products.prices, products.sale_prices, 1 + (order_id + source_line) % 6
FROM generate_series(1, 200) AS orders(order_id)
CROSS JOIN generate_series(1, 2) AS lines(source_line)
JOIN customers c ON c.id = 1 + (order_id - 1) % 12
CROSS JOIN LATERAL (
  SELECT string_agg(p.id::text, '|' ORDER BY p.id) AS ids,
    string_agg(p.name, '|' ORDER BY p.id) AS names,
    string_agg(p.category_id::text, '|' ORDER BY p.id) AS category_ids,
    string_agg(p.category, '|' ORDER BY p.id) AS category_names,
    string_agg(p.price::text, '|' ORDER BY p.id) AS prices,
    string_agg((CASE WHEN order_id % 5 = 0 THEN round(p.price * 0.9, 2) ELSE p.price END)::text,
      '|' ORDER BY p.id) AS sale_prices
  FROM catalog p
  WHERE p.id = 1 + (order_id + 3 * source_line + order_id / 7) % 8
     OR (source_line = 2 AND order_id IN (20, 85, 150)
         AND p.id = 1 + (order_id + 3 * source_line + order_id / 7 + 1) % 8)
) products;
