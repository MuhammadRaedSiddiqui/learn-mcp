import { requireRemoteApproval } from './approval.mjs';
requireRemoteApproval('check-post-seed.mjs');
import { withErrorReporting } from './database.mjs';
import { runRemoteChecks } from './remote-tenancy-checks.mjs';
import { remoteCheckDependencies } from './remote-check-dependencies.mjs';

await withErrorReporting(async () => {
  if (process.argv.length !== 2) throw new Error('Usage: node scripts/check-post-seed.mjs');
  const result = await runRemoteChecks('post-seed',remoteCheckDependencies());
  if (!result.passed) process.exitCode=1;
  console.log('Post-seed checks never write or refresh the deployment receipt.');
});
