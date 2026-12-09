import EmbeddedPostgres from "embedded-postgres";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { basename, dirname, join, resolve } from "node:path";
import { applyMigrations, connectorUrl, ownerRole, setTenant, setupError, transaction, withClient } from "./database.mjs";
import { checkLocalSeed } from "./check-local-seed.mjs";

async function freePort() {
  const probe = createServer();
  return new Promise((resolve, reject) => {
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close((error) => error ? reject(error) : resolve(port));
    });
  });
}

async function addFixture(client, orgId, id, label, price) {
  await setTenant(client, orgId);
  await client.query("INSERT INTO sales.customers VALUES ($1, $2, $3, $4, $3)", [orgId, id, label, `${id}@example.test`]);
  await client.query("INSERT INTO sales.categories VALUES ($1, $2, $3)", [orgId, id, label]);
  await client.query("INSERT INTO sales.products VALUES ($1, $2, $3, $2, $4)", [orgId, id, label, price]);
  await client.query("INSERT INTO sales.orders VALUES ($1, $2, $2, '2026-09-01')", [orgId, id]);
  await client.query("INSERT INTO sales.order_items VALUES ($1, $2, 1, $2, 1, $3)", [orgId, id, price]);
  await client.query(`
    INSERT INTO staging.flat_sales VALUES
      ($1, $2, 1, '2026-09-01', $2, $3, $4, $3, $2::integer::text, $3, $2::integer::text, $3, $5, $5, 1)
  `, [orgId, id, label, `${id}@example.test`, String(price)]);
}

export async function withLocalTenancy(run) {
  const port = await freePort();
  const scratch = resolve(".wrangler");
  await mkdir(scratch, { recursive: true });
  const root = await realpath(scratch);
  const dir = await mkdtemp(join(root, "tenancy-postgres-"));
  const password = randomUUID();
  const previousPassword = process.env.NEON_CONNECTOR_PASSWORD;
  process.env.NEON_CONNECTOR_PASSWORD = randomUUID();
  const postgres = new EmbeddedPostgres({
    databaseDir: join(dir, "cluster"),
    user: "postgres", password, port, persistent: true,
    initdbFlags: ["--wal-segsize=1", "--no-sync"],
    postgresFlags: ["-c", "listen_addresses=127.0.0.1", "-c", "lc_messages=C", "-c", "max_wal_size=64MB"],
    onLog: () => {},
    onError: () => console.error("Local PostgreSQL reported a connection error."),
  });
  let started = false;
  try {
    await postgres.initialise();
    await postgres.start();
    started = true;
    const url = (database) => `postgresql://postgres:${password}@127.0.0.1:${port}/${database}`;
    await withClient(url("postgres"), async (admin) => {
      await admin.query("CREATE DATABASE neondb");
      await admin.query("CREATE DATABASE stockroom_enterprise");
    });
    const shared = url("neondb");
    const enterprise = url("stockroom_enterprise");
    for (const db of [shared, enterprise]) await withClient(db, applyMigrations);
    const sharedConnector = connectorUrl(shared);
    const enterpriseConnector = connectorUrl(enterprise);
    await checkLocalSeed({ shared, enterprise }, { shared: sharedConnector, enterprise: enterpriseConnector });
    await withClient(shared, (client) => transaction(client, async () => {
      await client.query(`SET LOCAL ROLE ${ownerRole}`);
      await addFixture(client, "tenancy-shared", 701, "Shared register", 11);
      await addFixture(client, "tenancy-enterprise", 899, "Shared foreign sentinel", 100);
    }));
    await withClient(enterprise, (client) => transaction(client, async () => {
      await client.query(`SET LOCAL ROLE ${ownerRole}`);
      await addFixture(client, "tenancy-enterprise", 801, "Dedicated register", 22);
      await addFixture(client, "tenancy-shared", 799, "Dedicated foreign sentinel", 200);
    }));
    await run({ shared, sharedConnector, enterpriseConnector });
  } finally {
    try {
      if (started) await postgres.stop();
    } finally {
      if (previousPassword === undefined) delete process.env.NEON_CONNECTOR_PASSWORD;
      else process.env.NEON_CONNECTOR_PASSWORD = previousPassword;
      const target = await realpath(dir);
      if (dirname(target) !== root || !basename(target).startsWith("tenancy-postgres-")) {
        throw setupError("Refused to remove a database outside the isolated test folder.");
      }
      await rm(target, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }
  }
}
