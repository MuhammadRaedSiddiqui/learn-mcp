import { requireRemoteApproval } from './approval.mjs';
import { spawnSync } from 'node:child_process';
import { mkdir, writeFile, rm } from 'node:fs/promises';
import { withErrorReporting } from './database.mjs';
import { runRemoteChecks } from './remote-tenancy-checks.mjs';
import { remoteCheckDependencies } from './remote-check-dependencies.mjs';

// Sole receipt writer. Invalidate any prior receipt before rechecking so a failed
// retry cannot leave old authorization available to the deploy guard.
export async function runPreDeploy({runChecks=runRemoteChecks, dependencies=remoteCheckDependencies,
  storage={rm,mkdir,writeFile}, log=console.log, error=console.error} = {}) {
  await storage.rm('.wrangler/remote-checks.json',{force:true});
  const evidence = await runChecks('pre-deploy',dependencies());
  if (!evidence.passed) {
    error('Deployment receipt NOT written: pre-deploy checks failed.');
    return false;
  }
  await storage.mkdir('.wrangler',{recursive:true});
  await storage.writeFile('.wrangler/remote-checks.json',JSON.stringify(evidence,null,2));
  log('Pre-deploy receipt written: .wrangler/remote-checks.json. No deployment performed.');
  return true;
}

// The PowerShell wrapper checks live branch metadata before prompting. Never
// pass passwords via argv, environment variables inherited by cf, or disk.
export function maskedDependencies(raw, deps = remoteCheckDependencies()) {
  let input;
  try { input = JSON.parse(raw); } catch { throw Error('Invalid masked input'); }
  const { owner, connector } = input ?? {};
  if (typeof owner !== 'string' || !owner || typeof connector !== 'string' ||
      !/^[A-Za-z0-9]{32,128}$/.test(connector) || owner === connector) throw Error('Invalid masked input');
  return maskedDatabaseAccess(owner, connector, deps);
}

export function maskedDatabaseAccess(owner, connector, deps = remoteCheckDependencies()) {
  if (typeof owner !== 'string' || !owner) throw Error('Missing owner password');
  const t = deps.targets();
  if (t.neonProjectId !== 'shy-tree-03096015' || t.neonBranchId !== 'br-twilight-rain-bihh0im5' ||
      t.neonBranchName !== 'step-20' || t.neonHost !== 'ep-floral-field-bieymmw7.c-5.ap-southeast-1.aws.neon.tech') {
    throw Error('Unexpected Step 20 Neon target');
  }
  const url = (db, role, password) =>
    'postgresql://' + role + ':' + encodeURIComponent(password) + '@' + t.neonHost + '/' + db + '?sslmode=verify-full';
  const databases = { shared:'neondb', enterprise:'stockroom_enterprise' };
  const owners = {}, connectors = new Map();
  for (const [tier, db] of Object.entries(databases)) {
    owners[tier] = url(db,'neondb_owner',owner);
    if (connector) connectors.set(owners[tier],url(db,'learn_mcp_step_20_connector',connector));
  }
  return { ...deps, tenantDatabases:()=>owners, connectorUrl(value) {
    if (!connectors.has(value)) throw Error('Unrecognized database');
    return connectors.get(value);
  }};
}

if (import.meta.main) requireRemoteApproval('check-remote-tenancy.mjs');
if (import.meta.main) await withErrorReporting(async () => {
  if (process.argv.length === 2) {
    const child = spawnSync('pwsh', ['-NoProfile','-File','scripts/neon-step20.ps1','-Action','PreDeploy'], {stdio:'inherit'});
    if (child.error) throw child.error;
    process.exitCode = child.status ?? 1;
    return;
  }
  if (process.argv.length !== 3 || process.argv[2] !== '--masked-input') throw Error('Unexpected preflight arguments');
  let raw = '';
  for await (const chunk of process.stdin.setEncoding('utf8')) raw += chunk;
  const deps = maskedDependencies(raw);
  if (!await runPreDeploy({dependencies:()=>deps})) process.exitCode=1;
});
