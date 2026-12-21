import { requireRemoteApproval } from './approval.mjs';
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { ownerRole, setTenant, setupError, tenantDatabases, transaction, withClient, withErrorReporting } from "./database.mjs";
import { d1Json } from './cloudflare.mjs';

const sqlString = (value) => "'" + value.replaceAll("'", "''") + "'";

function d1(scope, sql) {
  return d1Json(sql, scope, !/^\s*SELECT\b/i.test(sql));
}

function ensureCompany(query, spec, adminId) {
  const slug = sqlString(spec.slug);
  const [existing] = query(`SELECT id FROM organization WHERE slug = ${slug}`);
  if (existing) {
    const [admin] = query(`SELECT role FROM member WHERE organizationId = ${sqlString(existing.id)} AND userId = ${sqlString(adminId)}`);
    if (admin?.role !== "admin") throw setupError(`The supplied admin does not own the existing ${spec.slug} company.`);
    return existing.id;
  }
  // Adopt the admin's personal company from sign-up when available. Keep its D1 ID.
  const [personal] = query(`
    SELECT o.id FROM organization o JOIN member m ON m.organizationId = o.id
    WHERE o.slug = ${sqlString("personal-" + adminId)} AND m.userId = ${sqlString(adminId)} AND m.role = 'admin'
  `);
  const name = sqlString(spec.name);
  if (personal) {
    query(`UPDATE organization SET slug = ${slug}, name = ${name} WHERE id = ${sqlString(personal.id)}`);
    return personal.id;
  }
  const id = sqlString(randomUUID());
  const userId = sqlString(adminId);
  query(`
    INSERT INTO organization (id, name, slug, createdAt) VALUES (${id}, ${name}, ${slug}, ${Date.now()});
    INSERT INTO member (id, organizationId, userId, role, createdAt)
    VALUES (${sqlString(randomUUID())}, ${id}, ${userId}, 'admin', ${Date.now()});
  `);
  const [company] = query(`SELECT id FROM organization WHERE slug = ${slug}`);
  if (!company) throw setupError(`D1 did not return the ID for ${spec.slug}.`);
  return company.id;
}

async function seedSales(url, orgId, spec) {
  return withClient(url, client => seedSalesData(client, orgId, spec));
}
export async function seedSalesData(client, orgId, spec) {
  return transaction(client, async () => {
    await client.query(`SET LOCAL ROLE ${ownerRole}`);
    await setTenant(client, orgId);
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 6))", [orgId]);
    await client.query(`
      INSERT INTO sales.customers VALUES ($1, $2, $3, $4, 'Karachi')
      ON CONFLICT DO NOTHING
    `, [orgId, spec.base, spec.name + " customer", spec.slug + "@example.test"]);
    await client.query("INSERT INTO sales.categories VALUES ($1, $2, $3) ON CONFLICT DO NOTHING",
      [orgId, spec.base, spec.name + " supplies"]);
    await client.query(`INSERT INTO sales.products (org_id, product_id, name, category_id, catalog_price, description)
      VALUES ($1, $2, $3, $2, 25, $4) ON CONFLICT DO NOTHING`,
      [orgId, spec.base, spec.name + " product", spec.tier === "shared"
        ? "An insulated cold box for keeping vaccines cold during delivery."
        : "A refrigerated carrier for transporting temperature sensitive vaccines."]);
    for (const [offset, date] of ["2026-09-01", "2026-09-02", "2026-09-03"].entries()) {
      const orderId = spec.base + offset;
      await client.query("INSERT INTO sales.orders VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING",
        [orgId, orderId, spec.base, date]);
      await client.query("INSERT INTO sales.order_items VALUES ($1, $2, 1, $3, 2, 25) ON CONFLICT DO NOTHING",
        [orgId, orderId, spec.base]);
      await client.query(`
        INSERT INTO staging.flat_sales VALUES
          ($1, $2, 1, $3, $4, $5, $6, 'Karachi', $4::integer::text, $7, $4::integer::text, $8, '25', '25', 2)
        ON CONFLICT DO NOTHING
      `, [orgId, orderId, date, spec.base, spec.name + " customer", spec.slug + "@example.test",
        spec.name + " product", spec.name + " supplies"]);
    }
  });
}

export async function seedCompanies(query, urls, emails, writeSales = (orgId,spec) => seedSales(urls[spec.tier],orgId,spec), verifiedUsers) {
  const users = new Map((verifiedUsers ?? query(`
    SELECT id, lower(email) AS email FROM "user" WHERE lower(email) IN (${emails.map(sqlString).join(", ")})
  `)).map(({ email, id }) => [email, id]));
  if (emails.some((email) => !users.has(email))) throw setupError("All three users must sign up in the selected D1 database before seeding.");
  const [sharedAdmin, sharedMember, enterpriseAdmin] = emails.map((email) => users.get(email));
  const companies = [
    { tier: "shared", binding: "HYPERDRIVE", slug: "stockroom-shared", name: "Stockroom Shared", base: 701, admin: sharedAdmin, member: sharedMember },
    { tier: "enterprise", binding: "HYPERDRIVE_ENTERPRISE", slug: "stockroom-enterprise", name: "Stockroom Enterprise", base: 801, admin: enterpriseAdmin, member: undefined },
  ];
  const seeded = [];
  for (const spec of companies) {
    const orgId = ensureCompany(query, spec, spec.admin);
    await writeSales(orgId,spec);
    const id = sqlString(orgId);
    const values = [spec.member].filter(Boolean).map((userId) =>
      `(${sqlString(randomUUID())}, ${id}, ${sqlString(userId)}, 'member', ${Date.now()})`);
    // Keep existing membership roles on reruns.
    if (values.length) query(`
      INSERT INTO member (id, organizationId, userId, role, createdAt)
      SELECT column1, column2, column3, column4, column5 FROM (VALUES ${values.join(",")})
      WHERE NOT EXISTS (SELECT 1 FROM member WHERE organizationId = column2 AND userId = column3);
    `);
    query(`UPDATE tenants SET tier = ${sqlString(spec.tier)}, database_binding = ${sqlString(spec.binding)} WHERE org_id = ${id}`);
    seeded.push({ name: spec.name, orgId, firstOrder: spec.base, lastOrder: spec.base + 2 });
  }
  return seeded;
}

if (import.meta.main) requireRemoteApproval('seed.mjs');
if (import.meta.main) {
  await withErrorReporting(async () => {
    const [scope, ...inputEmails] = process.argv.slice(2);
    const emails = inputEmails.map((email) => email.toLowerCase());
    if (!["--local", "--remote"].includes(scope) || emails.length !== 3 ||
        new Set(emails).size !== 3 || emails.some((email) => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) {
      throw setupError("Usage: node scripts/seed.mjs --local|--remote SHARED_ADMIN SHARED_MEMBER ENTERPRISE_ADMIN");
    }
    const seeded = await seedCompanies((sql) => d1(scope, sql), tenantDatabases(), emails);
    for (const { name, orgId, firstOrder, lastOrder } of seeded) {
      console.log(`${name} (D1 organization ID ${orgId}): seeded orders ${firstOrder}–${lastOrder}.`);
    }
  });
}
