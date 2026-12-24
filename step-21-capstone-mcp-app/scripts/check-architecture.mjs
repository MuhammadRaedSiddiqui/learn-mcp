import assert from 'node:assert/strict';
import { readdirSync,readFileSync } from 'node:fs';
import config from '../wrangler.json' with {type:'json'};
for(const dir of ['src','widgets']){
  for(const name of readdirSync(dir,{recursive:true})){
    if(!/\.[cm]?[jt]sx?$/.test(name))continue;
    const file=dir+'/'+name;
    const source=readFileSync(file,'utf8');
    if(file!=='src/database.ts'){
      assert.doesNotMatch(source,/['"]pg(?:\/[^'"]*)?['"]|app\.tenant_id|HYPERDRIVE\.connectionString|\bBEGIN ISOLATION\b/,file);
    }
    if(!['src/index.ts','src/user-state.ts'].includes(file)){
      assert.doesNotMatch(source,/USER_STATE\s*\./,file);
    }
    if(dir==='widgets')assert.doesNotMatch(source,/cloudflare:workers|\.\.\/src\/|dangerouslySetInnerHTML|\bfetch\s*\(|\.innerHTML\s*=/,file);
  }
}
for(const [mode,t] of Object.entries(config.env)){
  assert.ok(['production','staging'].includes(mode));
  assert.equal(t.name,'learn-mcp-step-21'+(mode==='staging'?'-staging':''));
  assert.equal(t.vars.BETTER_AUTH_URL,'https://'+t.name+'.himoshi052.workers.dev');
  assert.equal(t.observability.redact_query_string,true);
  assert.equal(t.observability.logs.invocation_logs,false);
  assert.ok(t.observability.traces.enabled);
}
console.log('Worker boundaries and environment targets passed.');
