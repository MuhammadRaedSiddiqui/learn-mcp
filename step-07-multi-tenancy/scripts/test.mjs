import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { withLocalTenancy } from "./local-tenancy-test.mjs";
import {
  businessTables, connectorRole, connectorUrl, databaseUrl, loadDatabaseArgs, ownerRole,
  setTenant, setupError, transaction, withClient, withErrorReporting,
} from "./database.mjs";

const testTenant = () => `step07-test-${randomUUID()}`;
const fixtures = new URL("../test/sales-fixtures.sql", import.meta.url);
const vitest = resolve("node_modules/vitest/vitest.mjs");

function runVitest(args, env, expectedFailure, cwd) {
  const child = spawnSync(process.execPath, [vitest, "run", ...args], {
    encoding: "utf8",
    env,
    cwd,
    stdio: env.STEP07_TEST_CONNECTOR ? "pipe" : "inherit",
  });
  if (child.error) throw child.error;
  if (expectedFailure) {
    const output = child.stdout + child.stderr;
    if (child.status !== 1 || !output.includes(expectedFailure) || !/AssertionError/.test(output)) {
      throw setupError("A drill did not fail at its expected assertion.");
    }
  } else {
    if (env.STEP07_TEST_CONNECTOR) {
      const url = new URL(env.STEP07_TEST_CONNECTOR);
      const output = [child.stdout, child.stderr].join("\n")
        .replaceAll(url.toString(), "[database connection]")
        .replaceAll(/postgres(?:ql)?:\/\/[^\s"']+/gi, "[database connection]")
        .replaceAll(url.password, "[redacted]")
        .replaceAll(decodeURIComponent(url.password), "[redacted]");
      process.stdout.write(output);
    }
    if (child.status !== 0) throw setupError("The Worker test run failed.");
  }
}

function testEnvironment(url, tenant, enterprise) {
  const env = { ...process.env };
  delete env.NEON_OWNER_URL;
  delete env.NEON_OWNER_URL_ENTERPRISE;
  delete env.NEON_CONNECTOR_PASSWORD;
  delete env.STEP07_TEST_CONNECTOR;
  delete env.STEP07_TEST_TENANT;
  delete env.STEP07_TEST_ENTERPRISE_CONNECTOR;
  if (url) {
    env.STEP07_TEST_CONNECTOR = url;
    env.STEP07_TEST_TENANT = tenant;
  }
  if (enterprise) env.STEP07_TEST_ENTERPRISE_CONNECTOR = enterprise;
  return env;
}

async function withToolDrill(variant, run) {
  const scratch = resolve(".wrangler");
  await mkdir(scratch, { recursive: true });
  const scratchRoot = await realpath(scratch);
  const workingCopy = await mkdtemp(join(scratchRoot, "step07-drill-"));
  try {
    // Give both the Worker bundler and Vitest the same changed sources. The
    // learner’s working files and secret files are outside this copy.
    for (const entry of ["src", "test", "migrations", "package.json", "vitest.config.ts", "tsconfig.json", "worker-configuration.d.ts"]) {
      await cp(entry, join(workingCopy, entry), {
        recursive: true,
        filter: (path) => !/(^\.dev\.vars|^\.env(?:\.|$)|secret|credential|\.pem$|\.key$)/i.test(basename(path)),
      });
    }
    if (variant === "unscoped") {
      const file = join(workingCopy, "src/sales-tools.ts");
      const source = (await readFile(file, "utf8")).replaceAll("\r\n", "\n");
      const scoped = "=> run(async (client, orgId) => {\n    const after = cursorKey(cursor);";
      if (!source.includes(scoped)) throw setupError("The unscoped drill could not locate list_orders.");
      const unscoped = scoped.replace("=> run", "=> unscoped");
      await writeFile(file, source.replace(scoped, unscoped) + `
import { Client as DrillClient } from "pg";
import { env as drillEnv } from "cloudflare:workers";
async function unscoped<T>(query: (client: DrillClient, orgId: string) => Promise<T>): Promise<T> {
  const client = new DrillClient({ connectionString: drillEnv.HYPERDRIVE.connectionString });
  try {
    await client.connect();
    return await query(client, tenant().orgId);
  } finally {
    await client.end();
  }
}
`);
    } else {
      const file = join(workingCopy, "src/sales-queries.ts");
      const source = (await readFile(file, "utf8")).replaceAll("\r\n", "\n");
      const predicate = "WHERE o.org_id = $1\n    AND ($2::date";
      if (!source.includes(predicate)) throw setupError("The missing-filter drill could not locate the list predicate.");
      await writeFile(file, source.replace(predicate, "WHERE $1::text IS NOT NULL\n    AND ($2::date"));
    }
    await run(workingCopy);
  } finally {
    const target = await realpath(workingCopy);
    if (dirname(target) !== scratchRoot || !basename(target).startsWith("step07-drill-")) {
      throw setupError("Refused to remove a drill directory outside the scratch folder.");
    }
    await rm(target, { recursive: true, force: true, maxRetries: 3 });
  }
}

async function withFixtures(owner, run) {
  const companyA = testTenant();
  const companyB = `${companyA}-b`;
  const batches = (await readFile(fixtures, "utf8")).split(/^-- company-[ab]\s*$/m).slice(1);
  await transaction(owner, async () => {
    for (const [index, company] of [companyA, companyB].entries()) {
      await setTenant(owner, company);
      for (const statement of batches[index].split(";").map((sql) => sql.trim()).filter(Boolean)) {
        await owner.query(statement, [company]);
      }
    }
  });
  try {
    await run(companyA, companyB);
  } finally {
    await transaction(owner, async () => {
      for (const company of [companyA, companyB]) {
        await setTenant(owner, company);
        for (const table of [...businessTables].reverse()) {
          await owner.query(`DELETE FROM ${table} WHERE org_id = $1`, [company]);
        }
      }
    });
  }
}

async function checkPrivileges(owner, connector) {
  const { rows: [roles] } = await owner.query(`
    SELECT
      (SELECT rolsuper OR rolbypassrls FROM pg_roles WHERE rolname = current_user) AS owner_bypass,
      (SELECT rolbypassrls FROM pg_roles WHERE rolname = $1) AS rolbypassrls,
      (SELECT rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication
       FROM pg_roles WHERE rolname = $1) AS connector_privileged
  `, [connectorRole]);
  if (roles.owner_bypass !== false || roles.rolbypassrls !== false || roles.connector_privileged !== false) {
    throw setupError("Both roles must be subject to RLS and the connector must be unprivileged.");
  }
  const { rows } = await owner.query(`
    SELECT c.relrowsecurity, c.relforcerowsecurity,
      NOT has_table_privilege(current_user, c.oid, 'TRUNCATE') AS owner_forbidden,
      NOT has_table_privilege($1, c.oid, 'TRUNCATE') AS connector_forbidden,
      (SELECT count(*)::integer FROM pg_policy p WHERE p.polrelid = c.oid
        AND p.polroles = ARRAY[0::oid] AND p.polcmd = '*'
        AND pg_get_expr(p.polqual, p.polrelid) = '(org_id = current_setting(''app.tenant_id''::text, true))'
        AND pg_get_expr(p.polwithcheck, p.polrelid) = pg_get_expr(p.polqual, p.polrelid)) AS all_roles,
      (SELECT count(*)::integer FROM pg_policy p WHERE p.polrelid = c.oid) AS policies
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname || '.' || c.relname = ANY($2::text[])
  `, [connectorRole, businessTables]);
  if (rows.length !== businessTables.length || rows.some((row) =>
    !row.relrowsecurity || !row.relforcerowsecurity || !row.owner_forbidden ||
    !row.connector_forbidden || row.all_roles !== 1 || row.policies !== 1)) {
    throw setupError("Business tables must have forced RLS, one public policy, and no TRUNCATE grant.");
  }
  const { rows: [access] } = await connector.query(`
    SELECT
      EXISTS (SELECT 1 FROM pg_namespace n WHERE has_schema_privilege(n.oid, 'CREATE'))
        OR has_database_privilege(current_database(), 'CREATE,TEMP') AS ddl,
      EXISTS (
        SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname NOT IN ('pg_catalog', 'information_schema')
          AND p.prosecdef AND has_function_privilege(p.oid, 'EXECUTE') AND has_schema_privilege(n.oid, 'USAGE')
      ) AS definer,
      EXISTS (
        SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname NOT IN ('pg_catalog', 'information_schema')
          AND (c.relkind = 'm' OR (c.relkind = 'v' AND NOT coalesce('security_invoker=true' = ANY(c.reloptions), false)))
          AND has_any_column_privilege(c.oid, 'SELECT') AND has_schema_privilege(n.oid, 'USAGE')
      ) AS unsafe_view
  `);
  if (access.ddl || access.definer || access.unsafe_view) {
    throw setupError("Connector can change schema or access a privileged routine or view.");
  }
  console.log("Database privileges PASS: forced RLS, connector NOBYPASSRLS, no schema changes, TRUNCATE, or unsafe routines and views.");
}

async function checkMigratedDemo(owner) {
  await transaction(owner, async () => {
    await setTenant(owner, "demo");
    const { rows: [demo] } = await owner.query(`
      SELECT
        (SELECT count(*)::int FROM public.schema_migrations
         WHERE filename IN ('001_flat_sales.sql', '002_first_normal_form.sql', '003_second_normal_form.sql',
           '004_third_normal_form.sql', '005_tenant_isolation.sql')) AS migrations,
        (SELECT count(*)::int FROM staging.flat_sales WHERE org_id = $1) AS flat,
        (SELECT count(*)::int FROM sales.order_items WHERE org_id = $1) AS items,
        (SELECT count(*)::int FROM sales.orders WHERE org_id = $1) AS orders,
        (SELECT sum(quantity * unit_price) FROM sales.order_items WHERE org_id = $1) =
        (SELECT sum(f.quantity * v.price::numeric) FROM staging.flat_sales f
         CROSS JOIN LATERAL unnest(string_to_array(f.unit_prices, '|')) AS v(price)
         WHERE f.org_id = $1) AS totals_match
    `, ["demo"]);
    if (demo.migrations !== 5 || demo.flat !== 400 || demo.items !== 403 || demo.orders !== 200 || !demo.totals_match) {
      throw setupError("Migration audit failed to preserve the Step 05 demo and its sales totals.");
    }
  });
  console.log("Migration audit PASS: five migrations recorded and Step 05 demo sales preserved.");
}

async function checkConstraints(owner, companyA, companyB) {
  const invalid = [
    [companyA, "INSERT INTO sales.customers VALUES ($1, 98, NULL, 'new@example.test', 'Lahore')", "23502"],
    [companyA, "INSERT INTO sales.order_items VALUES ($1, 1, 99, 1, 0, 10)", "23514"],
    [companyA, "INSERT INTO sales.customers VALUES ($1, 98, 'New', 'amina@example.test', 'Lahore')", "23505"],
    [companyA, "INSERT INTO sales.orders VALUES ($1, 1, 1, '2025-03-01')", "23505"],
    [companyB, "INSERT INTO sales.orders VALUES ($1, 99, 2, '2025-03-01')", "23503"],
    [companyB, "INSERT INTO sales.order_items VALUES ($1, 1, 99, 2, 1, 10)", "23503"],
  ];
  for (const [company, sql, expectedCode] of invalid) {
    await owner.query("BEGIN");
    let code;
    try {
      await setTenant(owner, company);
      await owner.query(sql, [company]);
    } catch (error) {
      code = error.code;
    } finally {
      await owner.query("ROLLBACK");
    }
    if (code !== expectedCode) throw setupError("Business constraints rejected an operation for the wrong reason.");
  }
  console.log("Business constraints PASS: null, check, uniqueness and tenant foreign keys.");
}

async function checkForeignInsert(client, companyA, companyB) {
  await setTenant(client, companyA);
  try {
    // Company B has this customer. The FK alone cannot reject the write.
    await client.query("INSERT INTO sales.orders VALUES ($1, 99, 77, '2025-01-01')", [companyB]);
  } catch (error) {
    if (error.code === "42501") return true;
    throw error;
  }
  return false;
}

async function tableMatrix(owner, connector, companyA, companyB) {
  for (const [role, client] of [["owner", owner], ["connector", connector]]) {
    await transaction(client, async () => {
      for (const table of businessTables) {
        const { rows } = await client.query(`SELECT EXISTS (SELECT 1 FROM ${table}) AS visible`);
        if (rows[0].visible) throw setupError(`Table matrix failed closed check for ${role} on ${table}.`);
      }
      await setTenant(client, companyA);
      for (const table of businessTables) {
        const { rows: [row] } = await client.query(`
          SELECT count(*) FILTER (WHERE org_id = $1)::integer AS own,
                 count(*) FILTER (WHERE org_id <> $1)::integer AS foreign_rows
          FROM ${table}`, [companyA]);
        if (!row.own || row.foreign_rows) throw setupError(`Table matrix failed for ${role} on ${table}.`);
      }
    });
    await client.query("BEGIN");
    try {
      if (!(await checkForeignInsert(client, companyA, companyB))) {
        throw setupError(`Table matrix did not reject a foreign order for ${role}.`);
      }
    } finally {
      await client.query("ROLLBACK");
    }
  }
  console.log("Table matrix PASS: six tables for owner and connector, including reads without tenant and a foreign order insert.");
}

async function checkPolicyDrill(owner, companyA, companyB) {
  // DDL and the matrix probe share a transaction. Other connections never see the changed policy.
  await owner.query("BEGIN");
  try {
    await owner.query("ALTER POLICY tenant_isolation ON sales.orders WITH CHECK (true)");
    if (await checkForeignInsert(owner, companyA, companyB)) {
      throw setupError("The WITH CHECK drill did not reproduce the rejected matrix assertion.");
    }
    console.log("WITH CHECK (true) drill: table matrix detected the unexpected foreign write.");
  } finally {
    await owner.query("ROLLBACK");
  }
}

await withErrorReporting(async () => {
  const args = process.argv.slice(2);
  if (!args.length && !process.env.STEP07_LOCAL_TEST) {
    await withLocalTenancy(async ({ shared, sharedConnector, enterpriseConnector }) => {
      await withClient(shared, async (owner) => {
        await owner.query(`SET ROLE ${ownerRole}`);
        await withFixtures(owner, async (companyA) => {
          runVitest([], testEnvironment(sharedConnector, companyA, enterpriseConnector));
        });
      });
    });
    return;
  }
  if (!(args[0] === "--env-file" && args[1] === ".env.neon-dev" && args.length === 2) &&
      !(process.env.STEP07_LOCAL_TEST === "1" && !args.length)) {
    throw setupError("Usage: npm run test:neon -- --env-file .env.neon-dev");
  }
  loadDatabaseArgs(args);
  const url = databaseUrl();
  if (!args.length && new URL(url).hostname !== "127.0.0.1") {
    throw setupError("Local integration tests must target an ephemeral loopback database.");
  }
  const connector = connectorUrl(url);
  const listMatrix = ["test/sales.test.ts", "-t", "data matrix isolates the list tool"];
  const queryCheck = ["test/query-scope.test.ts"];

  await withClient(url, async (owner) => {
    await owner.query(`SET ROLE ${ownerRole}`);
    await withClient(connector, (client) => checkPrivileges(owner, client));
    await checkMigratedDemo(owner);
    await withFixtures(owner, async (a, b) => {
      await checkConstraints(owner, a, b);
      await withClient(connector, (client) => tableMatrix(owner, client, a, b));
      runVitest([], testEnvironment(connector, a));
      await checkPolicyDrill(owner, a, b);
      await withClient(connector, (client) => tableMatrix(owner, client, a, b));
      const env = testEnvironment(connector, a);
      await withToolDrill("unscoped", (cwd) => runVitest(
        listMatrix, env, "The list tool must show the signed-in company's own orders", cwd,
      ));
      console.log("Query outside forTenant drill: tool matrix failed because Company A lost its own rows.");
      await withToolDrill("missing-org", (cwd) => {
        runVitest(listMatrix, env, undefined, cwd);
        runVitest(queryCheck, env, "list orders must constrain orders by org_id", cwd);
      });
      console.log("Missing org_id drill: the tool matrix passed and the query check failed.");
    });
    // Fresh fixture IDs prove the clean suite after all three drills.
    await withFixtures(owner, async (a, b) => {
      await withClient(connector, (client) => tableMatrix(owner, client, a, b));
      runVitest([], testEnvironment(connector, a));
    });
  });
});
