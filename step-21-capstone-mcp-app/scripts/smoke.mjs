import assert from 'node:assert/strict';
import config from '../wrangler.json' with {type:'json'};
const mode=process.argv[2];
assert.ok(['staging','production'].includes(mode));
const origin=config.env[mode].vars.BETTER_AUTH_URL;
assert.equal(origin,'https://learn-mcp-step-21'+(mode==='staging'?'-staging':'')+'.himoshi052.workers.dev');
const options={redirect:'error',signal:AbortSignal.timeout(15000)};
const path='/.well-known/oauth-protected-resource/mcp';
const metadata=await fetch(origin+path,options);
assert.equal(metadata.status,200);
assert.equal((await metadata.json()).resource,origin+'/mcp');
const probe=await fetch(origin+'/mcp',{...options,method:'POST',headers:{'Content-Type':'application/json'},
  body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/list',params:{}})});
assert.equal(probe.status,401);
assert.ok(probe.headers.get('www-authenticate')?.includes(origin+path));
assert.ok(probe.headers.get('x-request-id'));
console.log(mode+' resource discovery and anonymous refusal passed.');
