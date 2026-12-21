import pg from "pg";
import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { MigrationQueryError, migrationStatements, reportMigrationError, sanitize } from "./migration-diagnostics.mjs";
import { targets } from './targets.mjs';
import { assertRemoteApproval } from './approval.mjs';

// CLI-process memory only. The seed reads its own settings without putting
// them in process.env, so remember connection credentials before any error.
const connectionSecrets = new Set();

const migrations = new URL("../db/migrations/", import.meta.url);
const bootstrapOwner = new URL("../db/bootstrap-owner.sql", import.meta.url);
const rolesMigration = new URL("../db/migrate-roles.sql", import.meta.url);
export const ownerRole = "learn_mcp_step_20_owner";
export const connectorRole = "learn_mcp_step_20_connector";
export const businessTables = [
  "sales.customers", "sales.categories", "sales.products",
  "sales.orders", "sales.order_items", "staging.flat_sales",
];

export function setupError(message) {
  const error = new Error(message);
  error.name = "SetupError";
  return error;
}

export function loadDatabaseArgs(args) {
  if (args[0] !== "--env-file") return args;
  if (args[1] !== '.env.neon-step20') throw setupError('Choose .env.neon-step20 for this step.');
  tenantDatabases();
  return args.slice(2);
}

export function databaseUrl(variable = "NEON_OWNER_URL") {
  const value = process.env[variable];
  if (!value?.trim()) throw setupError(`Set ${variable} in the selected environment file.`);
  let url;
  try {
    url = new URL(value);
  } catch {
    throw setupError(`${variable} is not a valid URL. Copy the URL itself from Neon’s Connect dialog.`);
  }
  if (!["postgres:", "postgresql:"].includes(url.protocol) || !url.hostname || !url.username || url.pathname.length <= 1) {
    throw setupError("NEON_OWNER_URL must be a PostgreSQL URL with a role, host, and database name. Copy just the URL, without the psql command.");
  }
  if (/-pooler(?=\.)/i.test(url.hostname)) {
    throw setupError("NEON_OWNER_URL uses a pooled endpoint. Turn off connection pooling in Neon’s Connect dialog and copy the direct URL.");
  }
  if (url.hostname !== "127.0.0.1") {
    if (!url.hostname.endsWith(".neon.tech")) throw setupError("NEON_OWNER_URL must use the direct Neon database host from the Connect dialog.");
    if (!["require", "verify-ca", "verify-full"].includes(url.searchParams.get("sslmode"))) {
      throw setupError("NEON_OWNER_URL must include a supported TLS mode. Set sslmode=verify-full in the connection URL.");
    }
  }
  for (const key of url.searchParams.keys()) {
    if (!["sslmode", "channel_binding", "uselibpqcompat", "application_name"].includes(key)) {
      throw setupError("NEON_OWNER_URL has an unsupported query option. Use the direct Neon URL with only sslmode, channel_binding, uselibpqcompat, or application_name.");
    }
  }
  return url.toString();
}

export function tenantDatabases() {
  assertRemoteApproval();
  const expected = targets();
  // Require this step's explicitly named file, never an older shell session's
  // inherited connection variables. Programs read it; no values are logged.
  for (const key of ['NEON_OWNER_URL', 'NEON_OWNER_URL_ENTERPRISE', 'NEON_CONNECTOR_PASSWORD', 'STEP20_NEON_HOST']) delete process.env[key];
  try { process.loadEnvFile('.env.neon-step20.' + (process.env.STEP20_MODE || 'dev')); } catch {
    throw setupError('Fill the mode-specific Neon file with learn-mcp-2 step-20 branch credentials first.');
  }
  const shared = databaseUrl();
  const enterprise = databaseUrl("NEON_OWNER_URL_ENTERPRISE");
  const sharedConnection = new URL(shared);
  const enterpriseConnection = new URL(enterprise);
  if (!expected.neonHost || sharedConnection.hostname !== expected.neonHost ||
      !expected.neonProjectId || !expected.neonBranchId || sharedConnection.pathname !== '/neondb') {
    throw setupError('Confirm learn-mcp-2 public project/step-20 branch IDs and endpoint in resource-targets.json before remote database access.');
  }
  if (!process.env.STEP20_NEON_HOST || sharedConnection.hostname !== process.env.STEP20_NEON_HOST) {
    throw setupError('Confirm STEP20_NEON_HOST matches learn-mcp-2 step-20 branch endpoint.');
  }
  if (sharedConnection.host !== enterpriseConnection.host ||
      enterpriseConnection.pathname !== "/stockroom_enterprise" ||
      sharedConnection.pathname === enterpriseConnection.pathname) {
    throw setupError("Use neondb and stockroom_enterprise on learn-mcp-2 step-20 branch.");
  }
  connectorPassword();
  return { shared, enterprise };
}

function connectorPassword() {
  const password = process.env.NEON_CONNECTOR_PASSWORD;
  if (!password || !/^[!-~]{20,}$/.test(password)) {
    throw setupError("Set NEON_CONNECTOR_PASSWORD to a random password of at least 20 printable ASCII characters without spaces.");
  }
  return password;
}

export function connectorUrl(ownerUrl) {
  const url = new URL(ownerUrl);
  url.username = connectorRole;
  url.password = encodeURIComponent(connectorPassword());
  return url.toString();
}

export async function withErrorReporting(run) {
  try {
    await run();
  } catch (error) {
    if (error instanceof MigrationQueryError) {
      reportMigrationError(error);
      process.exitCode = 1;
      return;
    }
    const code = typeof error?.code === "string" && /^[A-Z0-9_]+$/.test(error.code) ? error.code : "";
    const message = sanitize(typeof error === "string" ? error : error?.message, connectionSecrets);
    console.error(error?.name === "SetupError" ? message
      : `Database command failed${code ? ` (${code})` : ""}: ${message}`);
    process.exitCode = 1;
  }
}

export async function withClient(connectionString, run) {
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(new URL(connectionString).hostname)) assertRemoteApproval();
  connectionSecrets.add(connectionString);
  const url = new URL(connectionString);
  connectionSecrets.add(url.toString());
  if (url.password) {
    connectionSecrets.add(url.password);
    try { connectionSecrets.add(decodeURIComponent(url.password)); } catch { /* Keep the encoded value redacted. */ }
  }
  if (url.hostname.endsWith(".neon.tech")) url.searchParams.set("sslmode", "verify-full");
  connectionSecrets.add(url.toString());
  const client = new pg.Client({ connectionString: url.toString(), connectionTimeoutMillis: 10_000 });
  client.on("error", () => console.error("The Postgres connection was interrupted."));
  let failed = false;
  try {
    await client.connect();
    return await run(client);
  } catch (error) {
    failed = true;
    throw error;
  } finally {
    try { await client.end(); } catch (error) {
      if (!failed) throw error;
    }
  }
}

export async function setTenant(client, orgId) {
  await client.query("SELECT set_config('app.tenant_id', $1, true)", [orgId]);
}

export async function transaction(client, run) {
  await client.query("BEGIN");
  try {
    const result = await run();
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  }
}

export async function applyMigrations(client, through) {
  if (through !== undefined && process.env.STEP20_LOCAL_DISPOSABLE !== 'true') throw setupError('Only local fixtures may simulate a partial ledger.');
  const files = (await readdir(migrations)).filter((name) => (through === undefined || Number(name.slice(0,3)) <= through) && /^\d{3}_[a-z0-9_]+\.sql$/.test(name)).sort();
  const roleStatements = [];
  let phase = "role provisioning";
  async function query(text, values, location = text, dataStatement = false) {
    try {
      return await client.query(text, values);
    } catch (error) {
      throw new MigrationQueryError(`${phase} transaction, ${location}`, error, dataStatement, roleStatements);
    }
  }
  async function runFile(sql, file) {
    for (const { text, line } of migrationStatements(sql)) {
      const command = text.match(/^[A-Z]+/i)?.[0].toUpperCase() ?? "SQL";
      if (file === "db/migrate-roles.sql") {
        const role = text.match(/\bCREATE ROLE (learn_mcp_step_20_(?:owner|connector))\b/)?.[1];
        if (role) roleStatements.push(`CREATE ROLE ${role}`);
      }
      await query(text, undefined, `${file}:${line} (${command})`, /^(WITH|INSERT|UPDATE|DELETE|COPY|MERGE)$/.test(command));
    }
  }
  await transaction({ query }, async () => {
    await query("SELECT pg_advisory_xact_lock(5030501)");
    const { rows: [{ present }] } = await query(
      "SELECT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = $1) AS present",
      [connectorRole], "check whether the connector role exists",
    );
    // If schema provisioning failed after this transaction committed, preserve its credential on retry.
    // Remote execution is an explicitly approved migration. The password is supplied privately
    // through this step's existing env-file loader and is never printed.
    const password = present ? undefined : connectorPassword();
    await runFile(await readFile(rolesMigration, "utf8"), "db/migrate-roles.sql");
    if (password !== undefined) {
      roleStatements.push(`ALTER ROLE ${connectorRole}`);
      await query(`ALTER ROLE ${connectorRole} PASSWORD ${pg.escapeLiteral(password)}`, undefined,
        `set the password for ${connectorRole}`);
    }
  });

  phase = "schema and grants";
  return transaction({ query }, async () => {
    await query("SELECT pg_advisory_xact_lock(5030501)");
    // pgvector is not a trusted extension: install as administrator, before
    // assuming the non-bypass migration owner. No external commands are used.
    await query("CREATE EXTENSION IF NOT EXISTS vector", undefined, "enable pgvector");
    const { rows: [admin] } = await query('SELECT rolsuper OR rolbypassrls AS bypass FROM pg_roles WHERE rolname = current_user');
    if (!admin.bypass) throw setupError('The migration administrative login must discover all tenant IDs before assuming the forced-RLS owner.');
    const { rows: [existing] } = await query("SELECT to_regclass('sales.products') IS NOT NULL AS present");
    const companies = existing.present
      ? (await query("SELECT DISTINCT org_id FROM sales.products")).rows.map(row => row.org_id)
      : [];
    await query("SELECT set_config('app.migration_tenants', $1, true)", [JSON.stringify([...new Set(['demo', ...companies])])]);
    await runFile(await readFile(bootstrapOwner, "utf8"), "db/bootstrap-owner.sql");
    await query(`SET LOCAL ROLE ${ownerRole}`);
    const { rows: [owner] } = await query(
      "SELECT rolsuper OR rolbypassrls AS bypass FROM pg_roles WHERE rolname = current_user", undefined, "check migration owner RLS privileges",
    );
    if (owner.bypass) throw setupError("Run migrations with the Neon owner role that is subject to forced RLS.");
    // Historical migrations are copied byte-for-byte. Their initial demo rows belong to this tenant.
    await setTenant({ query }, "demo");
    const { rows } = await query("SELECT filename, checksum FROM public.schema_migrations", undefined, "read the migration ledger");
    const recorded = new Map(rows.map(({ filename, checksum }) => [filename, checksum]));
    const applied = [];
    for (const file of files) {
      const sql = await readFile(new URL(file, migrations), "utf8");
      const checksum = createHash("sha256").update(sql.replace(/\r\n/g, "\n")).digest("hex");
      if (recorded.has(file)) {
        if (recorded.get(file) !== checksum) throw setupError(`Applied migration changed: ${file}. Add a new migration.`);
        continue;
      }
      // Keep Step 06 ledger checksums while using the new role on a fresh database.
      const statements = file < '008_' ? sql.replaceAll("learn_mcp_step_06_connector", connectorRole)
        .replaceAll("learn_mcp_step_07_connector", connectorRole)
        : sql.replaceAll('TO learn_mcp_step_19_connector', 'TO ' + connectorRole)
          .replaceAll('OWNER TO learn_mcp_step_19_owner', 'OWNER TO ' + ownerRole)
          .replaceAll('TO learn_mcp_step_19_outbox', 'TO learn_mcp_step_20_outbox')
          .replaceAll('TO learn_mcp_step_18_connector', 'TO ' + connectorRole)
          .replaceAll('OWNER TO learn_mcp_step_18_owner', 'OWNER TO ' + ownerRole)
          .replaceAll('TO learn_mcp_step_18_outbox', 'TO learn_mcp_step_20_outbox')
          .replaceAll('TO learn_mcp_step_17_connector', 'TO ' + connectorRole)
          .replaceAll('OWNER TO learn_mcp_step_17_owner', 'OWNER TO ' + ownerRole)
          .replaceAll('TO learn_mcp_step_17_outbox', 'TO learn_mcp_step_20_outbox')
          .replaceAll('TO learn_mcp_step_08_connector', `TO ${connectorRole}`)
          .replaceAll('TO learn_mcp_step_09_connector', `TO ${connectorRole}`)
          .replaceAll('TO learn_mcp_step_10_connector', `TO ${connectorRole}`)
          .replaceAll('TO learn_mcp_step_12_connector', `TO ${connectorRole}`)
          .replaceAll('TO learn_mcp_step_13_connector', `TO ${connectorRole}`)
          .replaceAll('TO learn_mcp_step_14_connector', `TO ${connectorRole}`)
          .replaceAll('TO learn_mcp_step_15_connector', `TO ${connectorRole}`)
          .replaceAll('OWNER TO learn_mcp_step_15_owner', `OWNER TO ${ownerRole}`)
          // Preserve Step 16 checksums while replaying into a fresh local database.
          .replaceAll('TO learn_mcp_step_16_connector', `TO ${connectorRole}`)
          .replaceAll('OWNER TO learn_mcp_step_16_owner', `OWNER TO ${ownerRole}`)
          .replaceAll('TO learn_mcp_step_16_outbox', 'TO learn_mcp_step_20_outbox');
      await runFile(statements, `db/migrations/${file}`);
      await query("INSERT INTO public.schema_migrations (filename, checksum) VALUES ($1, $2)", [file, checksum],
        `record ${file} in the migration ledger`, true);
      applied.push(file);
    }
    return applied;
  });
}
