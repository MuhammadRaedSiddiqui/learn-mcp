import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { readdir } from 'node:fs/promises';
import { withLocalTenancy } from './local-tenancy-test.mjs';
import { withErrorReporting } from './database.mjs';
import { checkMigrationUpgrade } from './check-migration-upgrade.mjs';
import { checkStep14Demo } from './check-step19-demo.mjs';
import { checkThreeUserSeed } from './check-three-user-seed.mjs';

await withErrorReporting(async () => {
  const files = process.argv.slice(2);
  if (files.some(file => !/^test\/[a-z0-9_/-]+\.test\.ts$/i.test(file))) {
    throw new Error('Optional arguments must be test/*.test.ts file paths. Tests always use disposable local databases.');
  }
  process.env.STEP19_LOCAL_DISPOSABLE = 'true';
  const deploymentChecks = await new Promise((resolve, reject) => {
    const child = spawn(process.execPath,['--test','test/deployment-checks.test.mjs','test/configuration.test.mjs','test/built-widgets.test.mjs','test/evals.test.mjs','test/smoke.test.mjs','test/modes.test.mjs','test/upgrade19.test.mjs','test/dashboard-render.test.mjs'],{stdio:'inherit'});
    child.on('error',reject);
    child.on('exit',resolve);
  });
  if (deploymentChecks !== 0) { process.exitCode=1; return; }
  await checkMigrationUpgrade();
  await checkStep14Demo();
  await checkThreeUserSeed();
  await withLocalTenancy(async ({ sharedConnector, enterpriseConnector, testTenant }) => {
    const env = { ...process.env, STEP19_TEST_CONNECTOR: sharedConnector,
      STEP19_TEST_ENTERPRISE_CONNECTOR: enterpriseConnector, STEP19_TEST_TENANT: testTenant,
      WRANGLER_SEND_METRICS: 'false', WRANGLER_LOG_PATH: resolve('.wrangler/logs') };
    for (const key of Object.keys(env)) if (/^NEON_|^WORKERS_AI_API_TOKEN$|HYPERDRIVE_LOCAL/.test(key)) delete env[key];
    // A fresh process per suite isolates Better Auth's JWKS cache and avoids
    // Windows workerd exits when Vitest replaces several Workers in one process.
    const suites = files.length ? files : (await readdir('test', { recursive: true }))
      .map(file => 'test/' + file.replaceAll('\\', '/')).filter(file => file.endsWith('.test.ts')).sort();
    let failed = 0;
    for (const suite of suites) {
      console.log(`Running isolated suite: ${suite}`);
      const code = await new Promise((resolve, reject) => {
        const child = spawn(process.execPath, ['node_modules/vitest/vitest.mjs', 'run', suite], { env: { ...env, STEP19_QUEUE_PATHS: String(suite === 'test/queue-paths.test.ts') }, stdio: ['ignore', 'pipe', 'pipe'] });
        for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => {
          process.stdout.write(chunk.toString().replace(/postgres(?:ql)?:\/\/[^\s"'<>]+/gi, '[local database]'));
        });
        child.on('error', reject);
        child.on('exit', resolve);
      });
      if (code !== 0) failed++;
    }
    console.log(`Isolated suites: ${suites.length - failed} passed, ${failed} failed, ${suites.length} total.`);
    if (failed) process.exitCode = 1;
  }).catch(error => {
    // This harness uses generated local fixtures only. Never expose URLs, even
    // when a socket or PostgreSQL setup error includes one in its message.
    if (error?.name !== 'MigrationQueryError') console.error('Local harness setup:',
      String(error?.message ?? 'unknown error').replace(/postgres(?:ql)?:\/\/[^\s"'<>]+/gi, '[local database]'));
    throw error;
  });
});
