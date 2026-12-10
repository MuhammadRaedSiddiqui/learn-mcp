import { readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { parseEnv } from 'node:util';
import { embed, MODEL } from '../src/embeddings.ts';
import { splitRules } from '../src/policy.ts';
import { replaceDocument, vectorLiteral } from '../src/retrieval-queries.ts';
import { ownerRole, setTenant, setupError, tenantDatabases, transaction, withClient, withErrorReporting } from './database.mjs';

await withErrorReporting(async () => {
  const scope = process.argv[2];
  if (!['--local', '--remote'].includes(scope) || process.argv.length !== 3) {
    throw setupError('Usage: npm run embed -- --local|--remote (D1 scope; Neon writes always need approval).');
  }
  // The dedicated filename and variable avoid overriding Wrangler credentials.
  // Do not print this file, the token, API responses, or database URLs.
  let credentials;
  try { credentials = parseEnv(await readFile('.env.workers-ai', 'utf8')); } catch {
    throw setupError('Fill .env.workers-ai with WORKERS_AI_API_TOKEN and CLOUDFLARE_ACCOUNT_ID.');
  }
  const token = credentials.WORKERS_AI_API_TOKEN;
  const account = credentials.CLOUDFLARE_ACCOUNT_ID;
  if (!token?.trim() || !/^[a-f0-9]{32}$/i.test(account ?? '')) {
    throw setupError('Fill WORKERS_AI_API_TOKEN and CLOUDFLARE_ACCOUNT_ID in .env.workers-ai.');
  }
  const urls = tenantDatabases();
  const childEnv = { ...process.env, WRANGLER_SEND_METRICS: 'false', WRANGLER_LOG_PATH: resolve('.wrangler/logs') };
  for (const key of Object.keys(childEnv)) if (/NEON_|WORKERS_AI_API_TOKEN|HYPERDRIVE_LOCAL/.test(key)) delete childEnv[key];
  const auth = spawnSync(process.execPath, ['node_modules/wrangler/bin/wrangler.js', 'd1', 'execute', 'AUTH_DB', scope,
    '--json', '--env-file', './test/local.public.vars', '--command',
    `SELECT t.org_id, t.tier, t.database_binding, o.slug FROM tenants t
     JOIN organization o ON o.id = t.org_id WHERE o.slug IN ('stockroom-shared', 'stockroom-enterprise')`],
    { encoding: 'utf8', env: childEnv });
  if (auth.status !== 0) throw setupError('Could not read Step 09 company routes from D1. Check D1 setup and login.');
  let companies;
  try { companies = JSON.parse(auth.stdout).flatMap(({ results }) => results ?? []); } catch {
    throw setupError('Could not decode Step 09 company routes.');
  }
  if (companies.length !== 2 || !companies.some(c => c.tier === 'shared' && c.database_binding === 'HYPERDRIVE' && c.slug === 'stockroom-shared') ||
    !companies.some(c => c.tier === 'enterprise' && c.database_binding === 'HYPERDRIVE_ENTERPRISE' && c.slug === 'stockroom-enterprise')) {
    throw setupError('Seed Step 09 Stockroom Shared and Enterprise companies before embedding.');
  }
  const ai = { EMBEDDER: 'workers-ai', AI: {
    async run(model, input) {
      const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/ai/run/${model}`, {
        method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(input), signal: AbortSignal.timeout(60_000),
      });
      if (!response.ok) throw setupError(`Workers AI request failed (HTTP ${response.status}); no response body logged.`);
      const body = await response.json();
      if (!body.success || !body.result) throw setupError('Workers AI did not return embeddings.');
      return body.result;
    },
  } };
  for (const company of companies) {
    const documents = [];
    for (const document of ['discounts', 'returns', 'credit']) {
      const passages = splitRules(await readFile(new URL(`../policies/${company.tier}/${document}.txt`, import.meta.url), 'utf8'));
      documents.push({ document, passages, vectors: await embed(ai, passages.map(p => p.content)) });
    }
    await withClient(urls[company.tier], async client => {
      await client.query(`SET ROLE ${ownerRole}`);
      const products = await transaction(client, async () => {
        await setTenant(client, company.org_id);
        return (await client.query('SELECT product_id, name, description FROM sales.products WHERE org_id = $1 ORDER BY product_id', [company.org_id])).rows;
      });
      const seededProductId = company.tier === 'shared' ? 701 : 801;
      const seededProductName = company.tier === 'shared' ? 'Stockroom Shared product' : 'Stockroom Enterprise product';
      if (!products.some(product => product.product_id === seededProductId && product.name === seededProductName)) {
        throw setupError('The expected seeded company product is missing. Run the company seed before embedding.');
      }
      for (const product of products) {
        product.previousDescription = product.description;
        if (product.product_id === seededProductId && product.name === seededProductName) {
          product.description = company.tier === 'shared'
            ? 'An insulated cold box for keeping vaccines cold during delivery.'
            : 'A refrigerated carrier for transporting temperature sensitive vaccines.';
        }
      }
      const productVectors = [];
      for (let i = 0; i < products.length; i += 64) productVectors.push(...await embed(ai, products.slice(i, i + 64).map(p => p.description)));
      await transaction(client, async () => {
        await setTenant(client, company.org_id);
        for (const { document, passages, vectors } of documents) {
          await replaceDocument(client, company.org_id, document, `${document} policy`, passages, vectors, MODEL);
        }
        for (const [index, product] of products.entries()) {
          const saved = await client.query(`UPDATE sales.products SET description = $5, description_embedding = $3::vector, description_embedding_model = $4
            WHERE org_id = $1 AND product_id = $2 AND description = $6`,
            [company.org_id, product.product_id, vectorLiteral(productVectors[index]), MODEL, product.description, product.previousDescription]);
          if (saved.rowCount !== 1) throw setupError('A product description changed while embedding; retry the load.');
        }
      });
      console.log(`${company.tier}: loaded 3 documents and ${products.length} product embeddings.`);
    });
  }
});
