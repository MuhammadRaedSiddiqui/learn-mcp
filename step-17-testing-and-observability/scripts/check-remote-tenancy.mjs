import { requireRemoteApproval } from './approval.mjs';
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

if (import.meta.main) requireRemoteApproval('check-remote-tenancy.mjs');
if (import.meta.main) await withErrorReporting(async () => {
  if (process.argv.length !== 2) throw new Error('Usage: node scripts/check-remote-tenancy.mjs');
  if (!await runPreDeploy()) process.exitCode=1;
});
