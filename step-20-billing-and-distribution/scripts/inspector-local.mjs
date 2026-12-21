import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { createServer } from 'node:net';
import { jwtVerify, createLocalJWKSet } from 'jose';
import { withLocalTenancy } from './local-tenancy-test.mjs';
import { TEST_BINDINGS } from '../test/runtime-config.ts';

// No Wrangler configuration, env file, account connection, or real credential is
// used. The billing guard reads disposable PGlite databases over loopback.
process.env.STEP20_LOCAL_DISPOSABLE = 'true';
await withLocalTenancy(async ({sharedConnector,enterpriseConnector}) => {
await mkdir('.wrangler/inspector', {recursive:true});
const bundle=resolve('.wrangler/inspector/worker.mjs');
await build({entryPoints:['src/index.ts'],outfile:bundle,bundle:true,format:'esm',platform:'node',target:'es2022',
  banner:{js:'import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);'},
  conditions:['workerd','worker','browser'],loader:{'.html':'text','.md':'text'},external:['cloudflare:workers','cloudflare:workflows'],alias:{'zod/v4':'zod'}});
const port=await new Promise((resolvePort,reject)=>{const listener=createServer();listener.once('error',reject);listener.listen(0,'127.0.0.1',()=>{
  const address=listener.address();const value=typeof address==='object'&&address?address.port:0;listener.close(error=>error?reject(error):resolvePort(value));
});});
const localBindings={...TEST_BINDINGS,BETTER_AUTH_URL:`http://127.0.0.1:${port}`};
const runtime=new Miniflare(convertV4MiniflareOptions({port,host:'127.0.0.1',workers:[{name:'step20-inspector',modules:true,scriptPath:bundle,
  compatibilityDate:'2026-12-13',compatibilityFlags:['global_fetch_strictly_public','fetch_redirect_error'],
  bindings:localBindings,d1Databases:['AUTH_DB'],kvNamespaces:['TENANT_KV'],
  hyperdrives:{HYPERDRIVE:sharedConnector,HYPERDRIVE_ENTERPRISE:enterpriseConnector},
  durableObjects:{COMPANY_USAGE:{className:'CompanyUsage',useSQLite:true},USER_STATE:{className:'UserState',useSQLite:true},COMPANY_EVENTS:{className:'CompanyEvents',useSQLite:true}},
  queueProducers:{ORDER_IMPORTS:'learn-mcp-step-20-order-imports',EVENTS:'learn-mcp-step-20-events'},
  workflows:{SALES_REPORT:{name:'learn-mcp-step-20-generate-sales-report',className:'GenerateSalesReport'}},
}]}));
const checks=[];
try {
  const endpoint=new URL('/mcp',await runtime.ready).href;
  const database=await runtime.getD1Database('AUTH_DB');
  for(const file of ['0001_auth.sql','0002_rate_limit.sql','0003_tenants.sql'])await database.exec((await readFile('migrations/'+file,'utf8')).replace(/\r?\n/g,' '));
  const pair=await crypto.subtle.generateKey({name:'Ed25519'},true,['sign','verify']);
  const publicKey=await crypto.subtle.exportKey('jwk',pair.publicKey);
  // Node 24 exports alg: Ed25519; the pinned Better Auth fixtures/signature
  // header use EdDSA. Normalize public metadata without changing the key.
  publicKey.alg='EdDSA';
  await database.prepare('INSERT INTO jwks (id,"publicKey","privateKey","createdAt",alg,crv) VALUES (?,?,?,?,?,?)')
    .bind('inspector-test-key',JSON.stringify(publicKey),'unused-test-placeholder',Date.now(),'EdDSA','Ed25519').run();
  await database.prepare('INSERT INTO "user" (id,name,email,"emailVerified","createdAt","updatedAt") VALUES (?,?,?,0,?,?)')
    .bind('inspector-user','Inspector fixture','inspector@example.test',Date.now(),Date.now()).run();
  await database.prepare('INSERT INTO organization(id,name,slug,"createdAt") VALUES (?,?,?,?)').bind('inspector-company','Inspector company','inspector-company',Date.now()).run();
  await database.prepare('INSERT INTO member(id,"organizationId","userId",role,"createdAt") VALUES (?,?,?,?,?)').bind('inspector-member','inspector-company','inspector-user','admin',Date.now()).run();
  const b64=value=>Buffer.from(typeof value==='string'?value:value).toString('base64url');
  const header=b64(JSON.stringify({alg:'EdDSA',kid:'inspector-test-key',typ:'at+jwt'}));
  const now=Math.floor(Date.now()/1000);
  const payload=b64(JSON.stringify({iss:localBindings.BETTER_AUTH_URL+'/api/auth',aud:localBindings.BETTER_AUTH_URL+'/mcp',sub:'inspector-user',azp:'inspector-client',client_id:'inspector-client',jti:crypto.randomUUID(),
    exp:now+1800,iat:now,scope:'mcp:tools company:read sales:read policy:read',
    'https://learn-mcp.example/claims/org_id':'inspector-company','https://learn-mcp.example/claims/user_id':'inspector-user'}));
  const jwt=header+'.'+payload+'.'+b64(new Uint8Array(await crypto.subtle.sign('Ed25519',pair.privateKey,new TextEncoder().encode(header+'.'+payload))));
  const published=await (await fetch(new URL('/api/auth/jwks',endpoint))).json();
  const publishedKey=published.keys?.find(key=>key.kid==='inspector-test-key');
  assert.ok(publishedKey,'The Worker must publish the test public key from the emulated D1 binding.');
  assert.equal(publishedKey.x,publicKey.x,'The Worker public key must match the signed fixture.');
  await jwtVerify(jwt,createLocalJWKSet(published),{issuer:localBindings.BETTER_AUTH_URL+'/api/auth',audience:localBindings.BETTER_AUTH_URL+'/mcp'});
  const probe=await fetch(endpoint,{method:'POST',headers:{Authorization:'Bearer '+jwt,'Content-Type':'application/json',Accept:'application/json, text/event-stream',
    'MCP-Protocol-Version':'2026-07-28','Mcp-Method':'server/discover'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'server/discover',params:{_meta:{
      'io.modelcontextprotocol/protocolVersion':'2026-07-28','io.modelcontextprotocol/clientInfo':{name:'inspector-preflight',version:'1'},'io.modelcontextprotocol/clientCapabilities':{},
    }}})});
  if(probe.status!==200) {
    const body=await probe.text();
    const classification=body.includes('Invalid token identity')?'claim-policy':body.includes('Invalid access token')?'signature-or-standard-claims':'authentication-library';
    const safe=body.replaceAll(jwt,'[test-token]').replaceAll(TEST_BINDINGS.BETTER_AUTH_SECRET,'[test-key]').replaceAll(TEST_BINDINGS.REQUEST_STATE_HMAC_KEY,'[test-key]')
      .replace(/Bearer\s+[^\s"<>]+/gi,'Bearer [redacted]').slice(0,400);
    throw new Error(`Local fixture token probe failed: HTTP ${probe.status}, ${classification}: ${safe}`);
  }
  const npm=resolve(dirname(process.execPath),'node_modules/npm/bin/npm-cli.js');
  async function inspector(label,args,expected=0,authenticated=true) {
    const result=await new Promise((resolveResult,reject)=>{
      const child=spawn(process.execPath,[...(process.env.LOCAL_INSPECTOR_CLI?[resolve(process.env.LOCAL_INSPECTOR_CLI)]:[npm,'exec','--yes','--cache',resolve('.wrangler/npm-cache'),'--package=@modelcontextprotocol/inspector@2.20.0','--',
        'mcp-inspector']),'--cli',endpoint,'--transport','http','--protocol-era','modern','--stored-auth-only','--format','json',
        ...(authenticated?['--header','Authorization: Bearer '+jwt]:[]),...args],
        {stdio:['ignore','pipe','pipe'],env:{...process.env,MCP_AUTO_OPEN_ENABLED:'false'}});
      let stdout='',stderr='';child.stdout.on('data',chunk=>stdout+=chunk);child.stderr.on('data',chunk=>stderr+=chunk);
      child.on('error',reject);child.on('exit',code=>resolveResult({code,stdout,stderr}));
    });
    if(result.code!==expected) {
      // Never emit child output: Inspector may echo the disposable header.
      const diagnostic=result.stderr.split('\n').map(line=>{try{return JSON.parse(line).error;}catch{return null;}}).find(Boolean);
      const detail=String(diagnostic?.message??'').replaceAll(jwt,'[test-token]').replace(/Bearer\s+[^\s"<>]+/gi,'Bearer [redacted]').slice(0,240);
      throw new Error(`${label}: Inspector exited ${result.code}, expected ${expected}; class ${diagnostic?.code??'unknown'}, HTTP ${diagnostic?.status??'unknown'}: ${detail}`);
    }
    if(expected===1)assert.ok(result.stderr.includes('Insufficient scope: required')&&result.stderr.includes('company:admin'),'Inspector must specifically report the expected missing scope.');
    const parsed=result.stdout.trim()?JSON.parse(result.stdout):null;
    checks.push({check:label,exitCode:result.code,passed:true});console.log(label+': PASS');return parsed;
  }
  const tools=await inspector('Inspector tools/list strict',['--method','tools/list','--strict']);
  const list=tools.result?.tools??tools.tools;assert.equal(list.length,38);
  await inspector('Inspector resources/list',['--method','resources/list']);
  await inspector('Inspector dashboard resource',['--method','resources/read','--uri','ui://stockroom/dashboard.html']);
  await inspector('Inspector widget resource',['--method','resources/read','--uri','ui://stockroom/orders-table.html']);
  await inspector('Inspector usage widget',['--method','resources/read','--uri','ui://stockroom/usage.html']);
  const before = await inspector('Inspector initial usage',['--method','tools/call','--tool-name','get_my_plan']);
  assert.equal((before.result ?? before).structuredContent.used,0);
  await inspector('Inspector draft widget callback',['--method','tools/call','--tool-name','view_draft']);
  await inspector('Inspector read-only company tool',['--method','tools/call','--tool-name','list_my_companies']);
  const after = await inspector('Inspector usage after two tools',['--method','tools/call','--tool-name','get_my_plan']);
  assert.equal((after.result ?? after).structuredContent.used,2);
  await inspector('Inspector unauthenticated request refused',['--method','tools/list'],3,false);
  const denied=await fetch(endpoint,{method:'POST',headers:{Authorization:'Bearer '+jwt,'Content-Type':'application/json',Accept:'application/json, text/event-stream',
    'MCP-Protocol-Version':'2026-07-28','Mcp-Method':'tools/call','Mcp-Name':'invite_member'},body:JSON.stringify({jsonrpc:'2.0',id:2,method:'tools/call',params:{name:'invite_member',arguments:{email:'invitee@example.test'},_meta:{
      'io.modelcontextprotocol/protocolVersion':'2026-07-28','io.modelcontextprotocol/clientInfo':{name:'inspector-refusal-check',version:'1'},'io.modelcontextprotocol/clientCapabilities':{},
    }}})});
  assert.equal(denied.status,403);assert.ok(denied.headers.get('WWW-Authenticate').includes('company:admin'));
  assert.equal((await database.prepare('SELECT count(*) AS n FROM invitation').first()).n,0);
  checks.push({check:'Direct HTTP scope refusal and zero invitation writes',status:403,passed:true});
  // Inspector 2.20 reports this scope challenge as generic exit 1, with a
  // precise missing-scope message. Its unauthenticated case above uses exit 3.
  await inspector('Inspector insufficient scope refused',['--method','tools/call','--tool-name','invite_member','--tool-arg','email=invitee@example.test'],1);
  await mkdir('.wrangler/evidence', { recursive: true });
  await writeFile('.wrangler/evidence/inspector.json',JSON.stringify({passed:true,inspectorVersion:'2.20.0',checks},null,2)+'\n');
} finally {await runtime.dispose();}
});
