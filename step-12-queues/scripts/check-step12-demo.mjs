import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite-pgvector';
import { applyMigrations, ownerRole, setTenant, transaction } from './database.mjs';
import { companyId, seedStep12Demo } from './seed-step12-demo.mjs';

// Exercises only the exported insert logic in an in-memory database. The seed
// CLI, D1 lookup, owner-URL reader and remote connection path are never invoked.
export async function checkStep12Demo() {
  const db = await PGlite.create({ extensions: { vector }, onStderr: () => true });
  const client = { query: (sql, values) => db.query(sql, values) };
  const previous = process.env.NEON_CONNECTOR_PASSWORD;
  process.env.NEON_CONNECTOR_PASSWORD = randomUUID();
  const target = 'demo-check-a', foreign = 'demo-check-b', collision = 'demo-check-c';
  const tables = ['customers', 'categories', 'products', 'orders', 'order_items'];
  async function snapshot(orgId) {
    const result = {};
    for (const table of tables) result[table] = (await client.query(
      `SELECT to_jsonb(t) AS row FROM sales.${table} t WHERE org_id = $1 ORDER BY to_jsonb(t)::text`, [orgId],
    )).rows.map(row => row.row);
    return result;
  }
  try {
    await applyMigrations(client);
    await transaction(client, async () => {
      await client.query(`SET LOCAL ROLE ${ownerRole}`);
      await setTenant(client, foreign);
      await client.query("INSERT INTO sales.customers VALUES ($1, 970001, 'Foreign sentinel', 'foreign@example.test', 'Fictional city')", [foreign]);
      await client.query("INSERT INTO sales.categories VALUES ($1, 970001, 'Foreign category')", [foreign]);
      await client.query("INSERT INTO sales.products (org_id, product_id, name, category_id, catalog_price) VALUES ($1,970001,'Foreign product',970001,999)", [foreign]);
      await client.query("INSERT INTO sales.orders VALUES ($1,970001,970001,'2026-09-05')", [foreign]);
      await client.query('INSERT INTO sales.order_items VALUES ($1,970001,1,970001,1,999)', [foreign]);
    });
    const foreignBefore = await snapshot(foreign);
    assert.deepEqual(await seedStep12Demo(client, target), {
      customers: 5, categories: 1, products: 5, orders: 8, orderItems: 8,
    });
    const first = await snapshot(target);
    assert.deepEqual(tables.map(table => first[table].length), [5, 1, 5, 8, 8]);
    assert.deepEqual(await seedStep12Demo(client, target), {
      customers: 0, categories: 0, products: 0, orders: 0, orderItems: 0,
    });
    assert.deepEqual(await snapshot(target), first);
    assert.deepEqual(await snapshot(foreign), foreignBefore);
    const totals = (await client.query(`SELECT to_char(o.ordered_on, 'YYYY-MM') AS month,
      round(sum(i.quantity * i.unit_price),2)::text AS total
      FROM sales.orders o JOIN sales.order_items i USING (org_id,order_id)
      WHERE o.org_id=$1 GROUP BY 1 ORDER BY 1`, [target])).rows;
    assert.deepEqual(totals, [
      {month:'2026-09',total:'140.00'}, {month:'2026-10',total:'170.00'}, {month:'2026-11',total:'230.00'},
    ]);
    await transaction(client, async () => {
      await client.query(`SET LOCAL ROLE ${ownerRole}`);
      await setTenant(client, target);
      const rows = (await client.query('SELECT org_id FROM sales.customers')).rows;
      assert.equal(rows.length,5);
      assert.ok(rows.every(row => row.org_id === target), 'Forced RLS must hide the foreign company without a WHERE clause.');
    });
    await transaction(client, async () => {
      await client.query(`SET LOCAL ROLE ${ownerRole}`);
      await setTenant(client, collision);
      await client.query("INSERT INTO sales.customers VALUES ($1,970002,'Existing unrelated customer','existing@example.test','Fictional city')",[collision]);
    });
    const beforeConflict = await snapshot(collision);
    await assert.rejects(seedStep12Demo(client,collision), /conflicts with existing data/);
    assert.deepEqual(await snapshot(collision),beforeConflict, 'A conflict must roll back earlier inserts and preserve existing rows.');
    for (const invalid of ['', 'demo', "other' OR 1=1 --", '../another-company']) {
      assert.throws(() => companyId(invalid));
    }
    assert.deepEqual(await snapshot(foreign),foreignBefore);
    console.log('Step 12 demo seed checks PASS: exact counts and 3 totals, second-run no-op, foreign tenant unchanged, forced RLS, conflict rollback and invalid-ID rejection. No env file or remote database used.');
  } finally {
    if (previous === undefined) delete process.env.NEON_CONNECTOR_PASSWORD;
    else process.env.NEON_CONNECTOR_PASSWORD = previous;
    await db.close();
  }
}
