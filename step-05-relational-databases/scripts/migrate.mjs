import { applyMigrations, databaseUrl, setupError, withClient, withErrorReporting } from "./database.mjs";

await withErrorReporting(async () => {
  const name = process.argv[2] === "--test" ? "TEST_DATABASE_URL" : "DATABASE_URL";
  if (process.argv.length > 2 && (process.argv[2] !== "--test" || process.argv.length !== 3)) {
    throw setupError("Usage: npm run db:migrate [-- --test]");
  }
  const files = await withClient(databaseUrl(name), applyMigrations);
  console.log(files.length ? `Applied ${files.join(", ")}.` : "All migrations are already applied.");
});
