import pg from "pg";
import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";

const migrations = new URL("../db/migrations/", import.meta.url);

export function databaseUrl(name) {
  const value = process.env[name];
  if (!value?.trim()) throw setupError(`Set ${name} in the process environment.`);
  try {
    const url = new URL(value);
    if (!["postgres:", "postgresql:"].includes(url.protocol) || !url.hostname || url.pathname.length <= 1) {
      throw new Error();
    }
    return value;
  } catch {
    throw setupError(`${name} must be a PostgreSQL URL with an explicit host and database.`);
  }
}

export function withErrorReporting(run) {
  return run().catch((error) => {
    const code = typeof error.code === "string" && /^[A-Z0-9_]+$/.test(error.code) ? error.code : "";
    const detail = error instanceof Error && error.name === "SetupError" ? error.message : "";
    console.error(detail || `Database command failed${code ? ` (${code})` : ""}.`);
    process.exitCode = 1;
  });
}

export async function withClient(connectionString, run) {
  const client = new pg.Client({ connectionString, connectionTimeoutMillis: 10_000 });
  client.on("error", () => console.error("The Postgres connection was interrupted."));
  try {
    await client.connect();
    return await run(client);
  } finally {
    await client.end();
  }
}

export function setupError(message) {
  const error = new Error(message);
  error.name = "SetupError";
  return error;
}

export async function applyMigrations(client, resetTestSchema = false) {
  const files = (await readdir(migrations)).filter((name) => /^\d{3}_[a-z0-9_]+\.sql$/.test(name)).sort();
  const applied = [];
  await client.query("BEGIN");
  try {
    // Serialize migration and reset transactions on this database.
    await client.query("SELECT pg_advisory_xact_lock(5030501)");
    if (resetTestSchema) {
      // Drop only Step 05 objects, so unexpected dependencies stop the reset.
      await client.query(`
        DROP TABLE IF EXISTS sales.order_items, sales.orders, sales.products, sales.categories, sales.customers;
        DROP TABLE IF EXISTS sales_2nf.order_items, sales_2nf.orders, sales_1nf.lines, staging.flat_sales;
        DROP SCHEMA IF EXISTS sales, sales_2nf, sales_1nf, staging;
        DROP TABLE IF EXISTS public.schema_migrations;
      `);
    }
    await client.query(`
      CREATE TABLE IF NOT EXISTS public.schema_migrations (
        filename text PRIMARY KEY,
        checksum text NOT NULL,
        applied_at timestamptz NOT NULL DEFAULT now()
      )
    `);
    const { rows } = await client.query("SELECT filename, checksum FROM public.schema_migrations");
    const recorded = new Map(rows.map(({ filename, checksum }) => [filename, checksum]));
    for (const file of files) {
      const sql = await readFile(new URL(file, migrations), "utf8");
      const checksum = createHash("sha256").update(sql.replace(/\r\n/g, "\n")).digest("hex");
      if (recorded.has(file)) {
        if (recorded.get(file) !== checksum) throw setupError(`Applied migration changed: ${file}. Add a new migration.`);
        continue;
      }
      await client.query(sql);
      await client.query("INSERT INTO public.schema_migrations (filename, checksum) VALUES ($1, $2)", [file, checksum]);
      applied.push(file);
    }
    await client.query("COMMIT");
    return applied;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  }
}
