import { createServer } from 'node:http';
import { randomBytes, createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { setTimeout as wait } from 'node:timers/promises';
import { parseRpc } from '../evals/lib.mjs';

const origin = 'https://learn-mcp-step-18-production.himoshi052.workers.dev';
const mcp = origin + '/mcp';
const local = 'http://127.0.0.1:6274';
const redirect_uri = local + '/oauth/callback';
const send = globalThis.fetch;
const nonce = () => randomBytes(32).toString('base64url');
const denial = 'Order not found. Use an order ID from your current company.';
const scope = 'mcp:tools sales:read';
let failed = false, pending, sequence = 0;
let attempts = 0, unavailable = 0, limits = 0, transient = 0;
process.on('exit', () => console.log(process.env.STEP18_SMOKE_CHILD === '1' ? 'smoke' : 'parent',
  { attempts, HTTP503:unavailable, Error1102:limits, transient }));

function requireOK(condition) {
  if (!condition) throw new Error('Check failed');
}
function production(value) {
  const u = new URL(value);
  requireOK(u.origin === origin && !u.username && !u.password && !u.hash);
  return u;
}

// Only fixed diagnostic strings can reach stdout. Never dump exceptions.
function diagnostic(text) {
  let data;
  try { data = JSON.parse(text); } catch {}
  const message = data?.error_description ?? data?.error?.message ??
    data?.message ?? data?.error ?? data?.result?.content?.[0]?.text ?? text;
  return [denial, 'Unauthorized', 'Forbidden', 'Invalid access token',
    'invalid_grant', 'invalid_client', 'invalid_scope', 'invalid_request',
    'invalid_token', 'access_denied', 'Service Unavailable',
    'Worker exceeded resource limits'].includes(message) ? message : 'details withheld';
}

async function request(label, url, init = {}) {
  const target = production(url);
  const id = ++sequence;
  for (let n = 1; n <= 4; n++) {
    const tag = label + ' #' + id + ' attempt ' + n;
    attempts++;
    let r, text;
    try {
      r = await send(target, { ...init, redirect: 'manual', signal: AbortSignal.timeout(30000) });
      text = await r.clone().text();
    } catch {
      console.log(tag, r?.status ?? 'no HTTP status', 'transport or body read failed');
      throw new Error();
    }
    const cpu = /(?:error(?: code)?[\s:<>/a-z="-]{0,80}1102\b|worker exceeded resource limits)/i.test(text)
      && !r.ok;
    if (r.status === 503) unavailable++;
    if (cpu) limits++;
    if (r.status === 503 || cpu) transient++;
    console.log(tag, 'HTTP', r.status, cpu ? 'Error 1102' : '',
      r.ok ? '' : diagnostic(text));
    if (r.status !== 401 && r.status !== 403 && (r.status === 503 || cpu) && n < 4) {
      await wait(3000);
      continue;
    }
    return r;
  }
}

async function json(label, url, init) {
  const r = await request(label, url, init);
  requireOK(r.ok);
  return r.json();
}

const server = createServer((req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Type', 'text/plain');
  const reject = () => { res.statusCode = 400; res.end('Invalid callback'); };
  try {
    if (req.headers.host !== '127.0.0.1:6274' || req.method !== 'GET' || !pending) return reject();
    const u = new URL(req.url, local);
    if (u.origin !== local) return reject();
    if (u.pathname === pending.start) {
      res.writeHead(302, { Location: pending.url });
      return res.end();
    }
    const p = u.searchParams;
    if (u.pathname !== '/oauth/callback' || p.get('state') !== pending.state ||
        (p.has('iss') && p.get('iss') !== pending.issuer)) return reject();
    const current = pending;
    pending = undefined;
    if (p.has('error')) console.log('OAuth callback', diagnostic(p.get('error')));
    res.end('Callback received. Return to the chat.');
    current.finish(p.has('error') ? null : p.get('code'));
  } catch { reject(); }
});

async function login(role, email, auth, client_id) {
  const state = nonce(), verifier = nonce();
  const code_challenge = createHash('sha256').update(verifier).digest('base64url');
  const url = production(auth.authorization_endpoint);
  const params = { client_id, redirect_uri, response_type:'code', scope, resource:mcp,
    state, code_challenge, code_challenge_method:'S256', prompt:'login', login_hint:email };
  for (const [k,v] of Object.entries(params)) url.searchParams.set(k,v);
  const start = '/' + role + '/' + nonce();
  const code = await new Promise(resolve => {
    const timer = setTimeout(() => { pending = undefined; resolve(null); }, 1800000);
    pending = { start, url:url.href, state, issuer:auth.issuer,
      finish(value) { clearTimeout(timer); resolve(value); } };
    console.log(role, 'browser start', local + start);
  });
  requireOK(code);
  const data = await json(role + ' exchange', auth.token_endpoint, {
    method:'POST', body:new URLSearchParams({ grant_type:'authorization_code',
      client_id, redirect_uri, code, code_verifier:verifier, resource:mcp })
  });
  requireOK(typeof data.access_token === 'string' && data.access_token.length > 0);
  console.log(role, 'token length', data.access_token.length);
  return data.access_token;
}

async function smoke(a,b) {
  const env = { MCP_URL:mcp, MCP_TOKEN:a, MCP_TOKEN_B:b, ORDER_A:'701', ORDER_B:'801',
    NODE_OPTIONS:'--import=./scripts/live-test.mjs', STEP18_SMOKE_CHILD:'1' };
  if (process.env.SystemRoot) env.SystemRoot = process.env.SystemRoot;
  return new Promise(resolve => {
    const child = spawn(process.execPath, ['scripts/smoke.mjs','--isolation'],
      { env, stdio:['ignore','inherit','ignore'], windowsHide:true });
    child.once('error', () => resolve(false));
    child.once('close', status => resolve(status === 0));
  });
}

function rpc(method, name, args, token) {
  const version = '2026-07-28';
  return { method:'POST', headers:{
    'Content-Type':'application/json', Accept:'application/json, text/event-stream',
    'MCP-Protocol-Version':version, 'Mcp-Method':method,
    ...(name && {'Mcp-Name':name}), ...(token && {Authorization:'Bearer ' + token})
  }, body:JSON.stringify({jsonrpc:'2.0',id:1,method,params:{
    ...(name && {name,arguments:args}), _meta:{
      'io.modelcontextprotocol/protocolVersion':version,
      'io.modelcontextprotocol/clientInfo':{name:'step18-live',version:'1.0'},
      'io.modelcontextprotocol/clientCapabilities':{}
    }
  }}) };
}

async function shared(token) {
  for (const [label,name,args,valid] of [
    ['tools/list',null,{},r => !r.nextCursor && Array.isArray(r.tools) && r.tools.length === 31],
    ['list_orders','list_orders',{},r => Array.isArray(r.structuredContent?.orders)],
    ['get_order 701','get_order',{orderId:701},r => r.structuredContent?.orderId === 701],
    ['get_order 801 denied','get_order',{orderId:801},r => r.isError === true &&
      !r.structuredContent && r.content?.length === 1 && r.content[0].text === denial],
    ['monthly revenue','get_sales_summary',{groupBy:'month',from:'2026-01-01',to:'2026-12-31'},
      r => r.structuredContent?.groupBy === 'month' && Array.isArray(r.structuredContent.rows)]
  ]) {
    try {
      const response = await request(label,mcp,rpc(name?'tools/call':'tools/list',name,args,token));
      requireOK(response.ok);
      const body = parseRpc(await response.text(),response.headers.get('content-type'));
      if (body.error || body.result?.isError) console.log(label,diagnostic(JSON.stringify(body)));
      if (!name) console.log('tool count',Array.isArray(body.result?.tools) ? body.result.tools.length : 0);
      requireOK(body.id === 1 && !body.error && body.result &&
        (!body.result.isError || args.orderId === 801) && valid(body.result));
      console.log(label,'PASS');
    } catch { failed = true; console.log(label,'FAIL'); }
  }
}

async function main() {
  const r = await request('unauthenticated',mcp,rpc('tools/list'));
  requireOK(r.status === 401);
  const resource = await json('resource metadata',origin+'/.well-known/oauth-protected-resource/mcp');
  requireOK(resource.resource === mcp);
  const issuer = production(resource.authorization_servers[0]);
  requireOK(!issuer.search);
  const path = issuer.pathname === '/' ? '' : issuer.pathname;
  const auth = await json('authorization metadata',origin+'/.well-known/oauth-authorization-server'+path);
  requireOK(auth.issuer === resource.authorization_servers[0]);
  for (const key of ['authorization_endpoint','registration_endpoint','token_endpoint']) {
    production(auth[key]);
  }
  await new Promise((resolve,reject) => {
    server.once('error',reject);
    server.listen(6274,'127.0.0.1',resolve);
  });
  const client = await json('registration',auth.registration_endpoint,{
    method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({client_name:'Step 18 read-only checks',redirect_uris:[redirect_uri],
      token_endpoint_auth_method:'none',grant_types:['authorization_code'],response_types:['code']})
  });
  requireOK(typeof client.client_id === 'string' && client.client_id.length);
  const a = await login('shared','prodadmin@example.test',auth,client.client_id);
  const b = await login('enterprise','prodenterprise@example.test',auth,client.client_id);
  server.close();
  const ok = await smoke(a,b);
  console.log('smoke --isolation',ok?'PASS':'FAIL');
  failed = !ok;
  await shared(a);
}

if (process.env.STEP18_SMOKE_CHILD === '1') {
  globalThis.fetch = async (url,init) => {
    requireOK(String(url) === mcp && init.method === 'POST');
    const { method, params } = JSON.parse(init.body);
    requireOK(method === 'tools/list' || (method === 'tools/call' &&
      ['list_orders','get_order'].includes(params.name)));
    const label = method === 'tools/list' ? method : params.name;
    const role = init.headers.Authorization === 'Bearer ' + process.env.MCP_TOKEN ? 'A' : 'B';
    const r = await request('smoke '+role+' '+label,url,init);
    if (r.ok) {
      const body = parseRpc(await r.clone().text(),r.headers.get('content-type'));
      if (body.error || body.result?.isError) console.log('smoke',diagnostic(JSON.stringify(body)));
    }
    return r;
  };
} else {
  try { await main(); }
  catch { failed = true; console.log('Stopped: discovery, OAuth or transport check failed'); }
  finally { if (server.listening) server.close(); }
  if (failed) process.exitCode = 1;
}
