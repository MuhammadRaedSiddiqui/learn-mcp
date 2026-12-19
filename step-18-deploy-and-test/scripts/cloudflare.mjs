import { spawnSync } from 'node:child_process';
import { ACCOUNT_ID, targets } from './targets.mjs';
import { accountId, workerConfig } from './config.mjs';
import { assertRemoteApproval } from './approval.mjs';
import { redactCommandOutput } from './command-output.mjs';

function invoke(args) {
  targets();
  if (accountId !== ACCOUNT_ID || !/^learn-mcp-step-18(?:-production|-staging)?$/.test(workerConfig.name)) throw new Error('Wrong Cloudflare target.');
  if (!args.includes('--local')) assertRemoteApproval();
  const child = spawnSync(process.execPath, ['node_modules/cf/bin/cf', ...args], {
    encoding: 'utf8', timeout: 120_000,
    env: { ...process.env, CLOUDFLARE_ACCOUNT_ID: ACCOUNT_ID },
  });
  if (child.status !== 0) throw new Error(`cf ${args.slice(0,2).join(' ')} failed (exit ${child.status ?? 'not started'}).\n${redactCommandOutput([child.stdout,child.stderr,child.error?.message].filter(Boolean).join('\n'))}`);
  return child.stdout;
}
export function checkAccount() {
  const account = JSON.parse(invoke(['accounts', 'get']));
  if (account.id !== ACCOUNT_ID) throw new Error('The authenticated account does not match the configured Step 18 account.');
  return ACCOUNT_ID;
}
export function cloudflare(args, modifies = false) {
  if (modifies && !args.includes('--local')) checkAccount();
  return invoke(args);
}
export function d1Json(sql, scope = '--local', modifies = false) {
  if (!['--remote','--local'].includes(scope)) throw new Error('Choose D1 scope explicitly.');
  const args = ['d1', 'raw', workerConfig.env.AUTH_DB.id, '--sql', sql, ...(scope === '--local' ? ['--local'] : [])];
  const data = JSON.parse(cloudflare(args, modifies && scope === '--remote'));
  return (Array.isArray(data) ? data : [data]).flatMap(result => {
    if (result.success === false) throw new Error('D1 query failed.');
    const { columns = [], rows = [] } = result.results ?? result;
    return rows.map(row => Object.fromEntries(columns.map((column, index) => [column, row[index]])));
  });
}
