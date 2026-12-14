// Compatibility entry point; the pre-deploy command remains the sole receipt writer.
import { runPreDeploy } from './check-remote-tenancy.mjs';
import { withErrorReporting } from './database.mjs';
await withErrorReporting(async () => {
  if (process.argv.length !== 2) throw new Error('Usage: node scripts/check-step16-ready.mjs');
  if (!await runPreDeploy()) process.exitCode=1;
});
