import { spawnSync } from "node:child_process";
import { applyMigrations, databaseUrl, setupError, withClient, withErrorReporting } from "./database.mjs";

function databaseTarget(value) {
  const { hostname, port, pathname, searchParams } = new URL(value);
  const database = decodeURIComponent(pathname);
  // Refuse connection URI overrides that could bypass the target check.
  for (const key of searchParams.keys()) {
    if (!["sslmode", "sslrootcert", "channel_binding", "uselibpqcompat", "application_name"].includes(key)) {
      throw setupError("Use direct PostgreSQL URLs with an explicit host and database for tests.");
    }
  }
  return `${hostname.replace(/-pooler(?=\.)|\.$/g, "").toLowerCase()}:${Number(port || 5432)}${database}`;
}

await withErrorReporting(async () => {
  const production = databaseUrl("DATABASE_URL");
  const test = databaseUrl("TEST_DATABASE_URL");
  if (production === test || databaseTarget(production) === databaseTarget(test)) {
    throw setupError("TEST_DATABASE_URL must point at a different database from DATABASE_URL.");
  }
  if (/-pooler(?=\.)/.test(new URL(test).hostname)) {
    throw setupError("Use the direct (unpooled) TEST_DATABASE_URL for the test branch.");
  }
  await withClient(test, async (client) => {
    // Hold a session lock across the reset and the suite so two runs can't overwrite each other's data.
    await client.query("SELECT pg_advisory_lock(5030502)");
    const files = await applyMigrations(client, true);
    console.log(`Test database reset. Applied ${files.join(", ")}.`);
    const result = spawnSync(process.execPath, ["node_modules/vitest/vitest.mjs", "run", ...process.argv.slice(2)], {
      stdio: "inherit",
      env: { ...process.env, DATABASE_URL: "" },
    });
    if (result.error) throw result.error;
    process.exitCode = result.status ?? 1;
  });
});
