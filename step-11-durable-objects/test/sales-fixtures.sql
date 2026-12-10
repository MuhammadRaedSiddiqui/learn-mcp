-- The test runner executes each statement with the corresponding tenant set.
-- company-a
INSERT INTO sales.customers VALUES
  ($1, 1, 'Amina', 'amina@example.test', 'Karachi'), ($1, 2, 'Bilal', 'bilal@example.test', 'Islamabad');
INSERT INTO sales.categories VALUES ($1, 1, 'Office'), ($1, 2, 'Storage');
INSERT INTO sales.products (org_id, product_id, name, category_id, catalog_price) VALUES ($1, 1, 'Widget', 1, 12), ($1, 2, 'Gadget', 2, 20);
INSERT INTO sales.orders VALUES
  ($1, 1, 1, '2025-01-01'), ($1, 2, 2, '2025-01-02'), ($1, 3, 1, '2025-02-01');
INSERT INTO sales.order_items VALUES
  ($1, 1, 1, 1, 2, 10), ($1, 1, 2, 2, 1, 15), ($1, 2, 1, 1, 1, 10), ($1, 3, 1, 2, 3, 15);
INSERT INTO staging.flat_sales VALUES
  ($1, 1, 1, '2025-01-01', 1, 'Amina', 'amina@example.test', 'Lahore', '1', 'Widget', '1', 'Office', '12', '10', 2),
  ($1, 1, 2, '2025-01-01', 1, 'Amina', 'amina@example.test', 'Lahore', '2', 'Gadget', '2', 'Storage', '20', '15', 1),
  ($1, 2, 1, '2025-01-02', 2, 'Bilal', 'bilal@example.test', 'Islamabad', '1', 'Widget', '1', 'Office', '12', '10', 1),
  ($1, 3, 1, '2025-02-01', 1, 'Amina', 'amina@example.test', 'Karachi', '2', 'Gadget', '2', 'Storage', '20', '15', 3);
-- company-b
INSERT INTO sales.customers VALUES
  ($1, 1, 'Company B customer', 'other@example.test', 'Company B city'),
  ($1, 77, 'Company B only', 'only@example.test', 'Company B city');
INSERT INTO sales.categories VALUES ($1, 1, 'Company B category');
INSERT INTO sales.products (org_id, product_id, name, category_id, catalog_price) VALUES ($1, 1, 'Company B product', 1, 900), ($1, 77, 'Company B only product', 1, 999);
INSERT INTO sales.orders VALUES ($1, 1, 1, '2025-01-01');
INSERT INTO sales.order_items VALUES ($1, 1, 1, 1, 1, 900);
INSERT INTO staging.flat_sales VALUES
  ($1, 1, 1, '2025-01-01', 1, 'Company B customer', 'other@example.test', 'Company B city',
    '1', 'Company B product', '1', 'Company B category', '900', '900', 1);
