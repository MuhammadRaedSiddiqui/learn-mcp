import { requireRemoteApproval } from './approval.mjs';
import { maskedDatabaseAccess } from './check-remote-tenancy.mjs';
import { seedCompanies } from './seed.mjs';
import { seedStep14Demo, companyId } from './seed-step19-demo.mjs';
import { embedCompanies } from './embed.mjs';
import { d1Json } from './cloudflare.mjs';
import { validateResourceConfig } from './deployment-policy.mjs';
import { runRemoteChecks } from './remote-tenancy-checks.mjs';
import { withErrorReporting } from './database.mjs';

export function verifyConfig(deps) {
  const t = deps.targets();
  if (t.d1DatabaseId !== '453b7769-b5f5-4512-a43e-2921b42cd9d2' ||
      deps.accountId !== 'f52d1711723566b5ceb0b8d053a697e8') throw Error('Unexpected Step 19 target');
  validateResourceConfig(deps.config, t, deps.accountId);
}

export function routes(query) {
  const rows = query("SELECT t.org_id,t.tier,t.database_binding,o.slug FROM tenants t JOIN organization o ON o.id=t.org_id WHERE o.slug IN ('stockroom-shared','stockroom-enterprise')");
  if (rows.length !== 2 || rows[0].org_id === rows[1].org_id) throw Error('Expected two distinct companies');
  return ['shared','enterprise'].map(tier => {
    const binding = tier === 'shared' ? 'HYPERDRIVE' : 'HYPERDRIVE_ENTERPRISE';
    const row = rows.find(r => r.slug === 'stockroom-'+tier && r.tier === tier && r.database_binding === binding);
    if (!row) throw Error('Wrong Step 19 company route');
    return { tier, id:companyId(row.org_id) };
  });
}

if (import.meta.main) requireRemoteApproval('seed-step19.mjs');
if (import.meta.main) await withErrorReporting(async () => {
  const action = process.argv[2];
  if (process.argv.length !== 3 || !['Seed','Demo','Embed','PostSeed'].includes(action)) throw Error('Invalid action');
  let raw = '';
  for await (const chunk of process.stdin.setEncoding('utf8')) raw += chunk;
  let input;
  try { input = JSON.parse(raw); } catch { throw Error('Invalid masked input'); }
  const deps = maskedDatabaseAccess(input.owner);
  verifyConfig(deps);
  if (action === 'PostSeed') {
    const result = await runRemoteChecks('post-seed',{...deps, ownerPostSeed:true});
    if (!result.passed) process.exitCode = 1;
    else console.log('PostSeed PASS (read-only, connector login skipped)');
    return;
  }
  deps.checkAccount();
  const urls = deps.tenantDatabases();
  if (action === 'Seed') {
    const emails = input.emails;
    if (!Array.isArray(emails) || emails.length !== 3 || new Set(emails).size !== 3 ||
        !emails.every(s => /^[a-z0-9]+@example\.test$/.test(s))) throw Error('Invalid test identities');
    // Keep email literals out of cf arguments. Match only the signup identities in memory.
    const users = deps.d1Json("SELECT id,lower(email) AS email FROM \"user\" WHERE name LIKE 'Step 19 %'").filter(u=>emails.includes(u.email));
    if (users.length !== 3 || new Set(users.map(u=>u.id)).size !== 3) throw Error('Expected three distinct Step 19 accounts');
    const query = sql => d1Json(sql,'--remote',!/^\s*SELECT/i.test(sql));
    for (const row of await seedCompanies(query,urls,emails,undefined,users)) console.log(row.name, row.firstOrder, row.lastOrder);
    routes(deps.d1Json);
  } else if (action === 'Demo') {
    for (const {tier,id} of routes(deps.d1Json)) {
      console.log(tier, await deps.withClient(urls[tier], client => seedStep14Demo(client,id)));
    }
  } else {
    routes(deps.d1Json);
    await embedCompanies('--remote',urls,input.token,deps.accountId,true);
  }
  console.log(action + ' PASS');
});
