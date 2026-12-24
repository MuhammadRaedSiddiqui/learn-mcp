import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { mkdir, readFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { createServer } from 'node:net';
import { TEST_BINDINGS } from '../test/runtime-config.ts';
const url=process.env.STEP21_TEST_DB;
assert.equal(new URL(url).hostname,'127.0.0.1');
await mkdir('.wrangler/inspector', {recursive:true});
const bundle=resolve('.wrangler/inspector/worker.mjs');
await build({entryPoints:['src/index.ts'],outfile:bundle,bundle:true,format:'esm',platform:'node',target:'es2022',
  banner:{js:'import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);'},
  conditions:['workerd','worker','browser'],loader:{'.html':'text','.md':'text'},external:['cloudflare:workers','cloudflare:workflows'],alias:{'zod/v4':'zod'}});
const port=await new Promise((resolvePort,reject)=>{const listener=createServer();listener.once('error',reject);listener.listen(0,'127.0.0.1',()=>{
  const address=listener.address();const value=typeof address==='object'&&address?address.port:0;listener.close(error=>error?reject(error):resolvePort(value));
});});
const localBindings={...TEST_BINDINGS,BETTER_AUTH_URL:`http://127.0.0.1:${port}`};
const runtime=new Miniflare(convertV4MiniflareOptions({port,host:'127.0.0.1',workers:[{name:'inventory-inspector',modules:true,scriptPath:bundle,
  compatibilityDate:'2026-12-15',compatibilityFlags:['global_fetch_strictly_public','fetch_redirect_error'],
  bindings:localBindings,d1Databases:['AUTH_DB'],hyperdrives:{HYPERDRIVE:url},
  durableObjects:{USER_STATE:{className:'UserState',useSQLite:true}}
}]}));
try {
  const endpoint=new URL('/mcp',await runtime.ready).href;
  const database=await runtime.getD1Database('AUTH_DB');
  for(const file of ['0001_auth.sql','0002_rate_limit.sql'])await database.exec((await readFile('migrations/'+file,'utf8')).replace(/\r?\n/g,' '));
  const pair=await crypto.subtle.generateKey({name:'Ed25519'},true,['sign','verify']);
  const publicKey=await crypto.subtle.exportKey('jwk',pair.publicKey);
  // Node 24 exports alg: Ed25519; the pinned Better Auth fixtures/signature
  // header use EdDSA. Normalize public metadata without changing the key.
  publicKey.alg='EdDSA';
  await database.prepare('INSERT INTO jwks (id,"publicKey","privateKey","createdAt",alg,crv) VALUES (?,?,?,?,?,?)')
    .bind('inspector-test-key',JSON.stringify(publicKey),'unused-test-placeholder',Date.now(),'EdDSA','Ed25519').run();
  await database.prepare('INSERT INTO "user" (id,name,email,"emailVerified","createdAt","updatedAt") VALUES (?,?,?,0,?,?)')
    .bind('inspector-user','Inspector fixture','inspector@example.test',Date.now(),Date.now()).run();
  await database.prepare('INSERT INTO organization(id,name,slug,"createdAt") VALUES (?,?,?,?)').bind('company-1','Inspector company','company-1',Date.now()).run();
  await database.prepare('INSERT INTO member(id,"organizationId","userId",role,"createdAt") VALUES (?,?,?,?,?)').bind('inspector-member','company-1','inspector-user','manager',Date.now()).run();
  const b64=value=>Buffer.from(typeof value==='string'?value:value).toString('base64url');
  const header=b64(JSON.stringify({alg:'EdDSA',kid:'inspector-test-key',typ:'at+jwt'}));
  const now=Math.floor(Date.now()/1000);
  const payload=b64(JSON.stringify({iss:localBindings.BETTER_AUTH_URL+'/api/auth',aud:localBindings.BETTER_AUTH_URL+'/mcp',sub:'inspector-user',azp:'inspector-client',client_id:'inspector-client',jti:crypto.randomUUID(),
    exp:now+1800,iat:now,scope:'mcp:tools inventory:read inventory:write',
    'https://learn-mcp.example/claims/org_id':'company-1','https://learn-mcp.example/claims/user_id':'inspector-user'}));
  const jwt=header+'.'+payload+'.'+b64(new Uint8Array(await crypto.subtle.sign('Ed25519',pair.privateKey,new TextEncoder().encode(header+'.'+payload))));
  const cli=resolve('node_modules/@modelcontextprotocol/inspector/clients/launcher/build/index.js');
  async function check(method,args=[],authenticated=true) {
    const child=spawn(process.execPath,[cli,'--cli',endpoint,'--transport','http','--protocol-era','modern',
      '--stored-auth-only','--format','json',...(authenticated?['--header','Authorization: Bearer '+jwt]:[]),
      '--method',method,...args],{stdio:['ignore','pipe','pipe'],env:{...process.env,MCP_AUTO_OPEN_ENABLED:'false',
        HOME:resolve('.wrangler/inspector'),USERPROFILE:resolve('.wrangler/inspector')}});
    let data='';
    child.stdout.on('data',chunk=>data+=chunk);
    child.stderr.resume();
    const status=await new Promise((done,reject)=>{child.once('exit',done);child.once('error',reject)});
    assert.equal(status,authenticated?0:3,method+' Inspector exit '+status);
    if (!authenticated) return;
    const parsed=JSON.parse(data);
    return parsed.result??parsed;
  }
  const {tools}=await check('tools/list',['--strict']);
  assert.equal(tools.length,12);
  const stock=await check('tools/call',['--tool-name','get_stock']);
  assert.equal(stock.structuredContent.rows.find(r=>r.sku==='BOX-01').on_hand,3);
  const orderId='10000000-0000-4000-8000-000000000001';
  const receive=args=>check('tools/call',['--tool-name','receive_purchase_order','--tool-args-json',JSON.stringify({orderId,...args})]);
  const tape=async()=> (await check('tools/call',['--tool-name','get_stock'])).structuredContent.rows.find(r=>r.sku==='TAPE-01').on_hand;
  const before=await tape();
  const preview=await receive({});
  const challenge=JSON.parse(preview.content[0].text);
  assert.equal(challenge.confirmationRequired,true);
  assert.match(challenge.message,/add to stock: 4 x TAPE-01/);
  assert.equal(await tape(),before);
  const receipt=await receive({confirmationToken:challenge.confirmationToken,confirmationText:challenge.requiredText});
  assert.equal(receipt.structuredContent.status,'received');
  assert.equal(await tape(),before+4);
  console.log('Inspector fallback passed: preview left stock unchanged, confirmed receipt added four tape rolls.');
  const app=await check('resources/read',['--uri','ui://stockroom/stock.html']);
  assert.ok(app.contents[0].text.includes('<title>stock</title>'));
  await check('tools/list',[],false);
  console.log('Inspector passed: 12 tools, authenticated stock, stock widget, anonymous refusal.');
} finally {await runtime.dispose();}
