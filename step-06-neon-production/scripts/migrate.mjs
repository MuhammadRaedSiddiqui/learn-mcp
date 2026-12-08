import { applyMigrations, databaseUrl, loadDatabaseArgs, setupError, withClient, withErrorReporting } from "./database.mjs";

await withErrorReporting(async () => {
  if (loadDatabaseArgs(process.argv.slice(2)).length) {
    throw setupError("Usage: node ./scripts/migrate.mjs --env-file .env.neon-dev");
  }
  const files = await withClient(databaseUrl(), applyMigrations);
  console.log(files.length ? `Applied ${files.join(", ")}.` : "All migrations are already applied.");
});
