import { spawn } from 'node:child_process';
import { resolve } from 'node:path';

// Explicit null-device selection prevents implicit .env/.dev.vars loading.
const child = spawn(process.execPath, [
  'node_modules/wrangler/bin/wrangler.js', 'deploy',
  '--name', 'learn-mcp-step-09',
  '--env-file', process.platform === 'win32' ? 'NUL' : '/dev/null',
], {
  stdio: 'inherit',
  env: { ...process.env, CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV: 'false',
    WRANGLER_SEND_METRICS: 'false', WRANGLER_LOG_PATH: resolve('.wrangler/logs') },
});
child.on('error', error => { console.error(error.message); process.exitCode = 1; });
child.on('exit', code => { process.exitCode = code ?? 1; });
