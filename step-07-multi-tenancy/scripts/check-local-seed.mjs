import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { seedCompanies } from "./seed.mjs";
import { setTenant, transaction, withClient } from "./database.mjs";

export async function checkLocalSeed(urls, connectors) {
  const db = new DatabaseSync(":memory:");
  try {
    for (const file of ["0001_auth.sql", "0003_tenants.sql"]) {
      db.exec(await readFile(new URL(`../migrations/${file}`, import.meta.url), "utf8"));
    }
    const emails = ["shared-admin", "shared-member", "enterprise-admin", "enterprise-member", "both"]
      .map((name) => `${name}@example.test`);
    for (const [index, email] of emails.entries()) {
      db.prepare('INSERT INTO "user" (id, name, email, "emailVerified", "createdAt", "updatedAt") VALUES (?, ?, ?, 0, 0, 0)')
        .run(`seed-user-${index}`, "Seed user", email);
    }
    db.exec(`
      INSERT INTO organization (id, name, slug, createdAt)
      VALUES ('seed-user-0', 'Personal company', 'personal-seed-user-0', 0);
      INSERT INTO member (id, organizationId, userId, role, createdAt)
      VALUES ('seed-user-0', 'seed-user-0', 'seed-user-0', 'admin', 0);
    `);
    const query = (sql) => /^\s*SELECT\b/i.test(sql) ? db.prepare(sql).all() : db.exec(sql);
    const first = await seedCompanies(query, urls, emails);
    assert.deepEqual(await seedCompanies(query, urls, emails), first);
    const [shared, enterprise] = first;
    assert.equal(shared.orgId, "seed-user-0");
    const memberships = query("SELECT organizationId, userId, role FROM member ORDER BY userId, role");
    assert.equal(memberships.length, 6);
    assert.equal(memberships.filter(({ userId }) => userId === "seed-user-4").length, 2);
    assert.equal(memberships.filter(({ role }) => role === "admin").length, 2);
    const routes = query("SELECT org_id, database_binding FROM tenants ORDER BY tier DESC");
    assert.equal(routes.length, 2);
    assert.equal(routes[0].database_binding, "HYPERDRIVE");
    assert.equal(routes[1].database_binding, "HYPERDRIVE_ENTERPRISE");
    for (const [tier, own, foreign] of [["shared", shared, enterprise], ["enterprise", enterprise, shared]]) {
      await withClient(connectors[tier], (client) => transaction(client, async () => {
        await setTenant(client, own.orgId);
        const orders = await client.query("SELECT order_id FROM sales.orders ORDER BY order_id");
        assert.deepEqual(orders.rows.map((row) => row.order_id), [own.firstOrder, own.firstOrder + 1, own.lastOrder]);
        await setTenant(client, foreign.orgId);
        assert.equal((await client.query("SELECT order_id FROM sales.orders")).rowCount, 0);
      }));
    }
    console.log("Local seed check passed twice: stable company IDs, six memberships and three isolated orders per database.");
  } finally {
    db.close();
  }
}
