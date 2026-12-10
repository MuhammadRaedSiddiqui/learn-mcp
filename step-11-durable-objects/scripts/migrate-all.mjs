import { applyMigrations, setupError, tenantDatabases, withClient, withErrorReporting } from "./database.mjs";

await withErrorReporting(async () => {
  if (process.argv.length !== 2) throw setupError("Usage: npm run migrate:all");
  for (const [tier, url] of Object.entries(tenantDatabases())) {
    const files = await withClient(url, applyMigrations);
    console.log(files.length ? `${tier}: applied ${files.join(", ")}.` : `${tier}: already current.`);
  }
});
