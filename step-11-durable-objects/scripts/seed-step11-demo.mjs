import { spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import { ownerRole, setTenant, setupError, transaction, withClient, withErrorReporting } from './database.mjs';

// Reuse the Step 07/08 seed's transaction + forced-RLS owner pattern, but never
// create companies, inspect users, or seed another tenant to obtain sample rows.
export const demoCustomers = [
  'Demo Alder Supplies', 'Demo Birch Market', 'Demo Cedar Retail',
  'Demo Maple Depot', 'Demo Willow Trading',
];
export const demoProducts = [
  ['Demo Cedar Notebook', 10], ['Demo Birch Folder', 20], ['Demo Maple Storage Box', 30],
  ['Demo Willow Desk Tray', 40], ['Demo Pine Label Pack', 50],
];
export const demoOrders = [
  ['2026-09-05', 0, 1], ['2026-09-15', 1, 2], ['2026-09-25', 2, 3],
  ['2026-10-05', 3, 1], ['2026-10-15', 4, 2], ['2026-10-25', 0, 3],
  ['2026-11-05', 1, 4], ['2026-11-15', 2, 5],
];
const baseId = 970001;
const directory = fileURLToPath(new URL('..', import.meta.url));

export function companyId(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(value) || value === 'demo') {
    throw setupError('Pass one existing Step 11 D1 company ID (not the reserved demo tenant).');
  }
  return value;
}

async function insertDemoRow(client, table, row, keys) {
  // Table/column identifiers below are fixed by this source, never CLI input.
  const columns = Object.keys(row);
  const inserted = await client.query(`INSERT INTO ${table} (${columns.join(', ')})
    VALUES (${columns.map((_, i) => `$${i + 1}`).join(', ')}) ON CONFLICT DO NOTHING RETURNING 1`, Object.values(row));
  const values = [row.org_id, JSON.stringify(row), ...keys.map(key => row[key])];
  const existing = await client.query(`SELECT to_jsonb(t) @> $2::jsonb AS matches FROM ${table} t
    WHERE org_id = $1 AND ${keys.map((key, i) => `${key} = $${i + 3}`).join(' AND ')}`, values);
  if (existing.rows.length !== 1 || !existing.rows[0].matches) {
    throw setupError('A reserved demo ID, email or category name conflicts with existing data. The transaction was rolled back; no existing rows were changed.');
  }
  return inserted.rows.length;
}

export async function seedStep11Demo(client, inputCompanyId, migrationOwner = ownerRole) {
  const orgId = companyId(inputCompanyId);
  return transaction(client, async () => {
    // The cloned Step 10 branch retains its existing owner; no role migration is needed.
    if (![ownerRole, "learn_mcp_step_10_owner"].includes(migrationOwner)) throw setupError("Unexpected seed owner role.");
    await client.query(`SET LOCAL ROLE ${migrationOwner}`);
    const { rows: [role] } = await client.query('SELECT rolsuper OR rolbypassrls AS bypass FROM pg_roles WHERE rolname = current_user');
    if (!role || role.bypass) throw setupError('The Step 11 migration owner must enforce row-level security.');
    await client.query("SET LOCAL statement_timeout = '10s'");
    await setTenant(client, orgId);
    // Match create_order's per-company allocation lock, including concurrent reruns.
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 6))', [orgId]);
    const added = { customers: 0, categories: 0, products: 0, orders: 0, orderItems: 0 };
    for (const [i, name] of demoCustomers.entries()) {
      added.customers += await insertDemoRow(client, 'sales.customers', {
        org_id: orgId, customer_id: baseId + i, name,
        email: `step11-demo-${i + 1}@example.test`, city: 'Demo Harbor',
      }, ['customer_id']);
    }
    added.categories += await insertDemoRow(client, 'sales.categories', {
      org_id: orgId, category_id: baseId, name: 'Step 11 Demo Supplies',
    }, ['category_id']);
    for (const [i, [name, price]] of demoProducts.entries()) {
      added.products += await insertDemoRow(client, 'sales.products', {
        org_id: orgId, product_id: baseId + i, name, category_id: baseId,
        catalog_price: price, description: 'Fictional Step 11 demo supply item.',
      }, ['product_id']);
    }
    for (const [i, [date, product, quantity]] of demoOrders.entries()) {
      const orderId = baseId + i;
      added.orders += await insertDemoRow(client, 'sales.orders', {
        org_id: orgId, order_id: orderId, customer_id: baseId + product, ordered_on: date,
      }, ['order_id']);
      added.orderItems += await insertDemoRow(client, 'sales.order_items', {
        org_id: orgId, order_id: orderId, line_no: 1, product_id: baseId + product,
        quantity, unit_price: demoProducts[product][1],
      }, ['order_id', 'line_no']);
    }
    return added;
  });
}

function companyRoute(orgId) {
  // Validated ID contains no SQL metacharacters. Select routing only, no user,
  // session or OAuth tables. Do not pass local secret files to Wrangler.
  const response = spawnSync(process.execPath, [
    fileURLToPath(new URL('../node_modules/wrangler/bin/wrangler.js', import.meta.url)),
    'd1', 'execute', 'learn-mcp-step-11-auth', '--remote', '--json',
    '--env-file', process.platform === 'win32' ? 'NUL' : '/dev/null',
    '--command', `SELECT org_id, tier, database_binding FROM tenants WHERE org_id = '${orgId}'`,
  ], {
    cwd: directory, encoding: 'utf8', timeout: 45_000,
    env: { ...process.env, CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV: 'false',
      WRANGLER_SEND_METRICS: 'false', WRANGLER_LOG_PATH: `${directory}/.wrangler/logs` },
  });
  if (response.status !== 0) throw setupError('Could not verify company routing in learn-mcp-step-11-auth. Check Wrangler sign-in and the company ID; no seed was run.');
  let rows;
  try { rows = JSON.parse(response.stdout).flatMap(item => item.results ?? []); }
  catch { throw setupError('D1 returned unexpected routing data; no seed was run.'); }
  const route = rows[0];
  if (rows.length !== 1 || route.org_id !== orgId ||
      !((route.tier === 'shared' && route.database_binding === 'HYPERDRIVE') ||
        (route.tier === 'enterprise' && route.database_binding === 'HYPERDRIVE_ENTERPRISE'))) {
    throw setupError('Company ID is missing or has an invalid Step 11 database route; no seed was run.');
  }
  return route.tier;
}

async function ownerConnection(tier) {
  // Only the user's explicit CLI execution reaches this read. Importing the
  // testable seed function never reads any env file or opens a remote connection.
  let settings;
  try { settings = parseEnv(await readFile(new URL('../.env.neon-step11', import.meta.url), 'utf8')); }
  catch { throw setupError('Configure the git-ignored .env.neon-step11 privately before running this script.'); }
  const variable = tier === 'enterprise' ? 'NEON_OWNER_URL_ENTERPRISE' : 'NEON_OWNER_URL';
  let url;
  try { url = new URL(settings[variable]); }
  catch { throw setupError(`Set ${variable} privately in .env.neon-step11.`); }
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || !url.username ||
      !url.hostname.endsWith('.neon.tech') || /-pooler\./i.test(url.hostname) ||
      url.hostname !== settings.STEP11_NEON_HOST || url.pathname.length < 2 ||
      !['require', 'verify-ca', 'verify-full'].includes(url.searchParams.get('sslmode')) ||
      (tier === 'enterprise' ? url.pathname !== '/stockroom_enterprise' : url.pathname === '/stockroom_enterprise')) {
    throw setupError('Use the direct Step 11 owner URL, matching STEP11_NEON_HOST, the company database route, and a TLS sslmode. No seed was run.');
  }
  return url.toString();
}

if (import.meta.main) await withErrorReporting(async () => {
  if (process.argv.length !== 3) throw setupError('Usage: node scripts/seed-step11-demo.mjs COMPANY_ID');
  const orgId = companyId(process.argv[2]);
  const config = JSON.parse((await readFile(new URL('../wrangler.jsonc', import.meta.url), 'utf8')).replace(/^\s*\/\/.*$/gm, ''));
  if (config.name !== 'learn-mcp-step-11' ||
      config.d1_databases?.find(binding => binding.binding === 'AUTH_DB')?.database_name !== 'learn-mcp-step-11-auth') {
    throw setupError('This script must use only the Step 11 Worker and auth database.');
  }
  const tier = companyRoute(orgId);
  const added = await withClient(await ownerConnection(tier), client => seedStep11Demo(client, orgId, "learn_mcp_step_10_owner"));
  console.log(`Step 11 demo for company ${orgId} (${tier}): ${JSON.stringify(added)} newly inserted rows.`);
  console.log('Demo months: 2026-09 = 140.00; 2026-10 = 170.00; 2026-11 = 230.00 (sale currency).');
});
