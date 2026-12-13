import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { readFileSync } from 'node:fs';
import { ACCOUNT_ID, targets } from './targets.mjs';
import { redactCommandOutput } from './command-output.mjs';
function invoke(args) {
  targets();
  const config = JSON.parse(readFileSync('wrangler.jsonc','utf8').replace(/^\s*\/\/.*$/gm, ''));
  if (config.account_id !== ACCOUNT_ID || config.name !== 'learn-mcp-step-15') throw new Error('Wrong Cloudflare target.');
  const child = spawnSync(process.execPath, ['node_modules/wrangler/bin/wrangler.js', ...args, '--env-file', './test/local.public.vars'], {
    encoding: 'utf8', timeout: 120_000,
    env: { ...process.env, CLOUDFLARE_ACCOUNT_ID: ACCOUNT_ID, CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV: 'false',
      WRANGLER_SEND_METRICS: 'false', WRANGLER_LOG_PATH: resolve('.wrangler/logs') },
  });
  if (child.status !== 0) throw new Error(`Wrangler ${args.slice(0,2).join(' ')} failed (exit ${child.status ?? 'not started'}).\n${redactCommandOutput([child.stdout,child.stderr,child.error?.message].filter(Boolean).join('\n'))}`);
  return child.stdout;
}
export function checkAccount() {
  const identity = invoke(['whoami']).replace(/\u001b\[[0-9;]*m/g,'');
  const accounts = [...identity.matchAll(/│[^\r\n│]+│\s*([a-f0-9]{32})\s*│/gi)].map(m => m[1]);
  if (accounts.length !== 1 || accounts[0] !== ACCOUNT_ID) throw new Error('whoami did not identify only the approved new account. Stop.');
  return ACCOUNT_ID;
}
export function cloudflare(args, modifies = false) {
  if (modifies) checkAccount();
  return invoke(args);
}
export function d1Json(sql, scope = '--remote', modifies = false) {
  if (!['--remote','--local'].includes(scope)) throw new Error('Choose D1 scope explicitly.');
  return JSON.parse(cloudflare(['d1','execute','AUTH_DB',scope,'--json','--command',sql], modifies && scope === '--remote')).flatMap(r => r.results ?? []);
}
