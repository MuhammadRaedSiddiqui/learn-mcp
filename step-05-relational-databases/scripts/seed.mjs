import { databaseUrl, setupError, withClient, withErrorReporting } from "./database.mjs";

const copies = [
  `INSERT INTO sales.customers (org_id, customer_id, name, email, city)
    SELECT $1, customer_id, name, email, city FROM sales.customers WHERE org_id = 'demo'`,
  `INSERT INTO sales.categories (org_id, category_id, name)
    SELECT $1, category_id, name FROM sales.categories WHERE org_id = 'demo'`,
  `INSERT INTO sales.products (org_id, product_id, name, category_id, catalog_price)
    SELECT $1, product_id, name, category_id, catalog_price FROM sales.products WHERE org_id = 'demo'`,
  `INSERT INTO sales.orders (org_id, order_id, customer_id, ordered_on)
    SELECT $1, order_id, customer_id, ordered_on FROM sales.orders WHERE org_id = 'demo'`,
  `INSERT INTO sales.order_items (org_id, order_id, line_no, product_id, quantity, unit_price)
    SELECT $1, order_id, line_no, product_id, quantity, unit_price FROM sales.order_items WHERE org_id = 'demo'`,
  `INSERT INTO staging.flat_sales (
      org_id, order_id, source_line, ordered_on, customer_id, customer_name, customer_email,
      customer_city, product_ids, product_names, category_ids, category_names, catalog_prices,
      unit_prices, quantity
    )
    SELECT $1, order_id, source_line, ordered_on, customer_id, customer_name, customer_email,
      customer_city, product_ids, product_names, category_ids, category_names, catalog_prices,
      unit_prices, quantity
    FROM staging.flat_sales WHERE org_id = 'demo'`,
];

await withErrorReporting(async () => {
  const orgId = process.argv[2];
  if (process.argv.length !== 3 || !orgId || !/^[\w-]{1,128}$/.test(orgId) || orgId === "demo") {
    throw setupError("Usage: npm run seed -- <org_id from Step 05 D1>");
  }
  await withClient(databaseUrl("DATABASE_URL"), async (client) => {
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ");
    try {
      for (const sql of copies) {
        const result = await client.query(sql, [orgId]);
        if (result.rowCount === 0) throw setupError("The demo data is missing. Apply migrations first.");
      }
      await client.query("COMMIT");
      console.log("Seeded the company's flat and normalized sales.");
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      if (error.code === "23505") throw setupError("The company already has overlapping sales data. Nothing was copied.");
      throw error;
    }
  });
});
