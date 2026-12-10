import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { parseEnv } from 'node:util';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { embed, MODEL, validateVectors } from '../src/embeddings.ts';
import { connectorUrl, setupError, tenantDatabases, setTenant, withClient, transaction } from './database.mjs';

export async function realEnvironment() {
  // Only these two explicitly named private files supply credentials.
  // No credentials, raw API bodies or connection strings are ever printed.
  const settings = parseEnv(await readFile('.env.workers-ai', 'utf8'));
  const token = settings.WORKERS_AI_API_TOKEN;
  const account = settings.CLOUDFLARE_ACCOUNT_ID;
  if (!token?.trim() || !/^[a-f0-9]{32}$/i.test(account ?? '')) throw setupError('Workers AI private file is incomplete.');
  const urls = tenantDatabases();
  const env = { ...process.env, WRANGLER_SEND_METRICS: 'false', WRANGLER_LOG_PATH: resolve('.wrangler/logs') };
  for (const key of Object.keys(env)) if (/NEON_|TOKEN|SECRET|PASSWORD|HYPERDRIVE_LOCAL/.test(key)) delete env[key];
  const auth = spawnSync(process.execPath, ['node_modules/wrangler/bin/wrangler.js', 'd1', 'execute', 'AUTH_DB', '--remote', '--json',
    '--env-file', './test/local.public.vars', '--command',
    "SELECT t.org_id, t.tier, t.database_binding, o.slug FROM tenants t JOIN organization o ON o.id=t.org_id WHERE o.slug IN ('stockroom-shared','stockroom-enterprise')"],
    { encoding: 'utf8', env });
  if (auth.status !== 0) throw setupError('Could not read Step 10 company routes from remote D1.');
  const companies = JSON.parse(auth.stdout).flatMap(item => item.results ?? []);
  if (companies.length !== 2 || !companies.some(c => c.tier === 'shared' && c.database_binding === 'HYPERDRIVE' && c.slug === 'stockroom-shared') ||
    !companies.some(c => c.tier === 'enterprise' && c.database_binding === 'HYPERDRIVE_ENTERPRISE' && c.slug === 'stockroom-enterprise')) throw setupError('Unexpected Step 10 tenant routes.');
  const ai = { EMBEDDER: 'workers-ai', AI: { async run(model, input) {
    const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/ai/run/${model}`, {
      method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(input), signal: AbortSignal.timeout(60_000),
    });
    if (!response.ok) throw setupError(`Workers AI request failed (HTTP ${response.status}); response body not logged.`);
    const body = await response.json();
    if (!body.success || !body.result) throw setupError('Workers AI returned no embedding result.');
    return body.result;
  } } };
  async function read(company, callback) {
    const route = companies.find(row => row.tier === company);
    if (!route) throw setupError('Unknown eval company.');
    return withClient(connectorUrl(urls[company]), client => transaction(client, async () => {
      await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
      await client.query("SET LOCAL statement_timeout = '10s'");
      await setTenant(client, route.org_id);
      const { rows: [role] } = await client.query('SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname=current_user');
      if (role.rolsuper || role.rolbypassrls) throw setupError('Eval must use a non-bypass connector.');
      return callback(client, route.org_id);
    }));
  }
  async function vectors(texts, cacheName) {
    const hash = createHash('sha256').update(JSON.stringify({ model: MODEL, texts })).digest('hex');
    const path = `.wrangler/${cacheName}.json`;
    try {
      const cached = JSON.parse(await readFile(path, 'utf8'));
      if (cached.hash === hash) return validateVectors(cached.vectors, texts.length);
    } catch (error) { if (error.code !== 'ENOENT') throw setupError('Invalid local vector cache; inspect the public fixture cache before retrying.'); }
    const result = await embed(ai, texts);
    await mkdir('.wrangler', { recursive: true });
    await writeFile(path, JSON.stringify({ hash, model: MODEL, vectors: result }) + '\n');
    return result;
  }
  return { read, vectors };
}
