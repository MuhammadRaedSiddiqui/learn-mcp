import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { ownerRole, setTenant, setupError, tenantDatabases, transaction, withClient, withErrorReporting } from "./database.mjs";

const sqlString = (value) => "'" + value.replaceAll("'", "''") + "'";
const wrangler = resolve("node_modules/wrangler/bin/wrangler.js");

function d1(scope, sql) {
  const childEnv = { ...process.env, WRANGLER_SEND_METRICS: "false", WRANGLER_LOG_PATH: resolve(".wrangler/logs") };
  for (const name of ["NEON_OWNER_URL", "NEON_OWNER_URL_ENTERPRISE", "NEON_CONNECTOR_PASSWORD"]) delete childEnv[name];
  const child = spawnSync(process.execPath, [
    wrangler, "d1", "execute", "AUTH_DB", scope, "--json",
    "--env-file", "./test/local.public.vars", "--command", sql,
  ], { encoding: "utf8", env: childEnv });
  if (child.status !== 0) throw setupError("D1 seed command failed. Check the database ID, D1 migrations and selected scope.");
  return JSON.parse(child.stdout).flatMap(({ results }) => results ?? []);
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
  await withClient(url, (client) => transaction(client, async () => {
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
  }));
}

export async function seedCompanies(query, urls, emails) {
  const users = new Map(query(`
    SELECT id, lower(email) AS email FROM "user" WHERE lower(email) IN (${emails.map(sqlString).join(", ")})
  `).map(({ email, id }) => [email, id]));
  if (emails.some((email) => !users.has(email))) throw setupError("All five users must sign up in the selected D1 database before seeding.");
  const [sharedAdmin, sharedMember, enterpriseAdmin, enterpriseMember, both] = emails.map((email) => users.get(email));
  const companies = [
    { tier: "shared", binding: "HYPERDRIVE", slug: "stockroom-shared", name: "Stockroom Shared", base: 701, admin: sharedAdmin, member: sharedMember },
    { tier: "enterprise", binding: "HYPERDRIVE_ENTERPRISE", slug: "stockroom-enterprise", name: "Stockroom Enterprise", base: 801, admin: enterpriseAdmin, member: enterpriseMember },
  ];
  const seeded = [];
  for (const spec of companies) {
    const orgId = ensureCompany(query, spec, spec.admin);
    await seedSales(urls[spec.tier], orgId, spec);
    const id = sqlString(orgId);
    const values = [spec.member, both].map((userId) =>
      `(${sqlString(randomUUID())}, ${id}, ${sqlString(userId)}, 'member', ${Date.now()})`);
    // Keep existing membership roles on reruns.
    query(`
      INSERT INTO member (id, organizationId, userId, role, createdAt)
      SELECT column1, column2, column3, column4, column5 FROM (VALUES ${values.join(",")})
      WHERE NOT EXISTS (SELECT 1 FROM member WHERE organizationId = column2 AND userId = column3);
      UPDATE tenants SET tier = ${sqlString(spec.tier)}, database_binding = ${sqlString(spec.binding)} WHERE org_id = ${id};
    `);
    seeded.push({ name: spec.name, orgId, firstOrder: spec.base, lastOrder: spec.base + 2 });
  }
  return seeded;
}

if (import.meta.main) {
  await withErrorReporting(async () => {
    const [scope, ...inputEmails] = process.argv.slice(2);
    const emails = inputEmails.map((email) => email.toLowerCase());
    if (!["--local", "--remote"].includes(scope) || emails.length !== 5 ||
        new Set(emails).size !== 5 || emails.some((email) => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) {
      throw setupError("Usage: node scripts/seed.mjs --local|--remote SHARED_ADMIN SHARED_MEMBER ENTERPRISE_ADMIN ENTERPRISE_MEMBER BOTH_MEMBER");
    }
    const seeded = await seedCompanies((sql) => d1(scope, sql), tenantDatabases(), emails);
    for (const { name, orgId, firstOrder, lastOrder } of seeded) {
      console.log(`${name} (D1 organization ID ${orgId}): seeded orders ${firstOrder}–${lastOrder}.`);
    }
  });
}
