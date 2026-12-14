// Stage C only. Each invocation performs ONE requested resource creation, then saves public IDs.
// CLI output is captured and reduced to IDs; connection strings and credentials never reach stdout.
import {spawnSync} from 'node:child_process';
import {readFileSync,writeFileSync} from 'node:fs';
import {dirname,resolve} from 'node:path';
import {cloudflare} from './cloudflare.mjs';
import {targets} from './targets.mjs';
import {connectorUrl,tenantDatabases} from './database.mjs';
import {redactCommandOutput} from './command-output.mjs';

const action=process.argv[2];
const t=targets(),w=JSON.parse(readFileSync('wrangler.jsonc','utf8'));
function save() {
  writeFileSync('resource-targets.json',JSON.stringify(t,null,2)+'\n');
  writeFileSync('wrangler.jsonc',JSON.stringify(w,null,2)+'\n');
}
function object(raw) {
  const start=raw.indexOf('{'),end=raw.lastIndexOf('}');
  if(start<0||end<start)throw new Error('CLI did not return a resource object. No raw output printed.');
  return JSON.parse(raw.slice(start,end+1));
}
function resourceId(raw,uuid=false) {
  const pattern=uuid?/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/g:/\b[0-9a-f]{32}\b/g;
  const ids=[...new Set((raw.match(pattern)??[]).filter(id=>id!==t.cloudflareAccountId))];
  if(ids.length!==1)throw new Error('Could not select exactly one new public resource ID. Stop; no raw output printed.');
  return ids[0];
}
try {
  if(action==='d1') {
    if(!String(t.d1DatabaseId).startsWith('PENDING'))throw new Error('D1 already configured; refusing another creation.');
    const id=resourceId(cloudflare(['d1','create','learn-mcp-step-16-auth','--update-config=false'],true),true);
    t.d1DatabaseId=id;w.d1_databases[0].database_id=id;save();console.log('Step 16 D1 created: '+id);
  }else if(action==='kv') {
    if(!String(t.kvNamespaceId).startsWith('PENDING'))throw new Error('KV already configured; refusing another creation.');
    const id=resourceId(cloudflare(['kv','namespace','create','learn-mcp-step-16-tenants','--update-config=false'],true));
    t.kvNamespaceId=id;w.kv_namespaces[0].id=id;save();console.log('Step 16 KV created: '+id);
  }else if(['order-imports','order-imports-dlq','events','events-dlq'].includes(action)) {
    cloudflare(['queues','create','learn-mcp-step-16-'+action],true);
    console.log('Created queue learn-mcp-step-16-'+action);
  }else if(action==='neon-branch') {
    if(!String(t.neonBranchId).startsWith('PENDING'))throw new Error('Neon branch already configured; refusing another creation.');
    const parent=JSON.parse(readFileSync('../step-15-events/resource-targets.json','utf8'));
    if(parent.neonProjectId!==t.neonProjectId||parent.neonBranchId!==t.neonParentBranchId)throw new Error('Step 15 parent target changed. Stop.');
    const npm=resolve(dirname(process.execPath),'node_modules/npm/bin/npm-cli.js');
    const result=spawnSync(process.execPath,[npm,'exec','--yes','--cache',resolve('.wrangler/npm-cache'),'--package=neon@9.15.5','--','neon','branches','create',
      '--project-id',t.neonProjectId,'--name','step-16','--parent',t.neonParentBranchId,'--no-secrets','--output','json'],
      {encoding:'utf8',timeout:120000,stdio:['ignore','pipe','pipe']});
    if(result.status!==0)throw new Error(`Neon branch creation failed (exit ${result.status??'not started'}).\n${redactCommandOutput([result.stdout,result.stderr,result.error?.message].filter(Boolean).join('\n'))}`);
    const value=object(result.stdout),branch=value.branch,endpoint=value.endpoints?.find(e=>e.type==='read_write');
    if(branch?.name!=='step-16'||branch.project_id!==t.neonProjectId||branch.parent_id!==t.neonParentBranchId||
      !/^br-[a-z0-9-]+$/.test(branch.id)||!endpoint?.host?.endsWith('.neon.tech'))throw new Error('Unexpected Neon branch response; inspect dashboard before retrying.');
    t.neonBranchId=branch.id;t.neonHost=endpoint.host;save();console.log(`Neon step-16 created: ${t.neonBranchId}; host ${t.neonHost}`);
  }else if(action==='hyperdrive-shared'||action==='hyperdrive-enterprise') {
    const enterprise=action.endsWith('enterprise'),key=enterprise?'hyperdriveEnterpriseId':'hyperdriveSharedId';
    if(!String(t[key]).startsWith('PENDING'))throw new Error('Hyperdrive already configured; refusing another creation.');
    const urls=tenantDatabases(),binding=enterprise?'HYPERDRIVE_ENTERPRISE':'HYPERDRIVE';
    // Match Step 14 and Neon's Hyperdrive guide: require uses Cloudflare's WebPKI validation.
    // Owner migration URLs keep verify-full; Hyperdrive verify-full needs an uploaded CA ID.
    const raw=cloudflare(['hyperdrive','create','learn-mcp-step-16-'+(enterprise?'enterprise':'shared'),
      '--connection-string',connectorUrl(urls[enterprise?'enterprise':'shared']),'--caching-disabled','--sslmode','require','--update-config=false'],true);
    const id=resourceId(raw);t[key]=id;w.hyperdrive.find(h=>h.binding===binding).id=id;save();console.log('Step 16 Hyperdrive created: '+id);
  }else throw new Error('Choose d1, kv, neon-branch, order-imports[-dlq], events[-dlq], or hyperdrive-shared/enterprise.');
}catch(error) {
  console.error(redactCommandOutput(error instanceof Error?error.message:String(error)));
  process.exitCode=1;
}
