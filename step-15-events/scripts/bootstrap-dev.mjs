import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { checkAccount } from './cloudflare.mjs';
import { ACCOUNT_ID } from './targets.mjs';
// User-authorized auth bootstrap: code runs locally, D1 is the new remote DB.
// No queue consumer or Workflow instance is started by signing up.
checkAccount();
const config = JSON.parse((await readFile('wrangler.jsonc','utf8')).replace(/^\s*\/\/.*$/gm,''));
if (/^0+$/.test(config.d1_databases[0].database_id.replaceAll('-',''))) throw new Error('Configure the new D1 ID first.');
config.main='../src/bootstrap.ts'; config.vars.BETTER_AUTH_URL='http://localhost:8787';
config.vars.BETTER_AUTH_SECRET='test-only-local-bootstrap-secret-do-not-use-in-production';
// The signup-only local entrypoint uses the variable above. Keeping the
// production required-secret declaration would create a duplicate binding.
delete config.secrets;
config.d1_databases[0].remote=true; config.d1_databases[0].migrations_dir='../migrations';
// Authentication needs no business database. Dummy LOCAL origins are not used
// by signup; subsequent business/Workflow testing uses the regular dev command.
const unusedLocal = new URL('postgresql://127.0.0.1:1/unused');
unusedLocal.username='local'; unusedLocal.password='test-only';
for (const hd of config.hyperdrive) hd.localConnectionString=unusedLocal.toString();
await mkdir('.wrangler',{recursive:true});
await writeFile('.wrangler/bootstrap.json',JSON.stringify(config,null,2));
const child=spawn(process.execPath,['node_modules/wrangler/bin/wrangler.js','dev','--config','.wrangler/bootstrap.json',
  '--ip','127.0.0.1','--port','8787','--env-file',process.platform==='win32'?'NUL':'/dev/null'],{
  stdio:'inherit',env:{...process.env,CLOUDFLARE_ACCOUNT_ID:ACCOUNT_ID,WRANGLER_LOG_PATH:resolve('.wrangler/logs'),
    WRANGLER_SEND_METRICS:'false',BETTER_AUTH_SECRET:'test-only-local-bootstrap-secret-do-not-use-in-production'},
});
child.on('exit',code=>{process.exitCode=code??1;});
for (const signal of ['SIGINT','SIGTERM']) process.on(signal,()=>child.kill(signal));
