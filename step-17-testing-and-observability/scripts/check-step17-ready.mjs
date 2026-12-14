// Compatibility entry point; the pre-deploy command remains the sole receipt writer.
import { runPreDeploy } from './check-remote-tenancy.mjs';
import { withErrorReporting } from './database.mjs';
import { requireRemoteApproval } from './approval.mjs';
requireRemoteApproval('remote readiness checks');
await withErrorReporting(async () => {
  if (process.argv.length !== 2) throw new Error('Usage: node scripts/check-step17-ready.mjs');
  if (!await runPreDeploy()) process.exitCode=1;
});
