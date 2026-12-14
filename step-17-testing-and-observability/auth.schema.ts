import { DatabaseSync } from "node:sqlite";
import { createAuth } from "./src/auth";
import { readFileSync, readdirSync } from "node:fs";

// CLI-only empty SQLite database: same configuration/plugins, no secret files,
// no connection to D1. Generated SQL is applied separately with Wrangler.
const database = new DatabaseSync(":memory:");
// Compare against the committed SQL history, never a remote or secret database.
const migrations = new URL("./migrations/", import.meta.url);
for (const name of readdirSync(migrations).filter((name) => name.endsWith(".sql")).sort()) {
  database.exec(readFileSync(new URL(name, migrations), "utf8"));
}
export const auth = createAuth({
  database,
  secret: "test-only-schema-generation-not-a-production-secret",
  baseURL: "http://localhost:8787",
});
