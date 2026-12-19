import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { env, exports } from 'cloudflare:workers';
import { Client } from 'pg';
import { setupAuthFor, request, token } from './fixtures';
import { observeOperation, observeTool } from '../src/observability';
import { resolveTenant } from '../src/tenant';
import { forTenant } from '../src/postgres';
import { toolScopes } from '../src/permissions';

const org='tenancy-shared';
const secret='OBS_CANARY_SECRET_7391_never_production';
const email='obs-canary-7391@example.test';
let lines:string[];
beforeEach(async()=>{
  await setupAuthFor([org]);
  lines=[];
  for(const method of ['log','info','warn','error','debug','trace'] as const)vi.spyOn(console,method).mockImplementation((...args:unknown[])=>{lines.push(args.map(a=>typeof a==='string'?a:JSON.stringify(a)).join(' '));});
});
afterEach(()=>vi.restoreAllMocks());
const rows=()=>lines.map(line=>JSON.parse(line) as Record<string,unknown>);
const tools=()=>rows().filter(row=>row.event==='tool_call');
async function call(name:string,args:object={},bearer?:string){return request('tools/call',{name,arguments:args},bearer??await token('user-a',org));}
function noPrivateData(){
  const all=lines.join('\n');
  for(const value of [secret,email,'Shared register','Bearer ',env.BETTER_AUTH_SECRET,env.REQUEST_STATE_HMAC_KEY])expect(all.includes(value)).toBe(false);
  for(const row of rows())for(const key of ['arguments','message','stack','cause','email','headers','body','sql'])expect(Object.hasOwn(row,key)).toBe(false);
}

it('emits exactly one JSON tool summary with identity, request ID, timing and outcome',async()=>{
  const response=await call('get_order',{orderId:701});
  expect((await response.clone().json<{result:{isError?:boolean}}>()).result.isError).not.toBe(true);
  const summaries=tools();expect(summaries).toHaveLength(1);
  expect(summaries[0]).toMatchObject({event:'tool_call',tool:'get_order',userId:'user-a',companyId:org,result:'ok',errorType:null});
  expect(Object.keys(summaries[0]).sort()).toEqual(['event','tool','requestId','traceId','userId','companyId','durationMs','result','errorType'].sort());
  expect(summaries[0].requestId).toBe(response.headers.get('X-Request-Id'));
  expect(summaries[0].requestId).toMatch(/^[a-f0-9-]{36}$/);
  expect(typeof summaries[0].durationMs).toBe('number');expect(Number(summaries[0].durationMs)).toBeGreaterThanOrEqual(0);
  expect(rows().filter(row=>row.operation==='db.transaction')).toEqual(expect.arrayContaining([expect.objectContaining({requestId:summaries[0].requestId,result:'ok'})]));
  noPrivateData();
});
it('never logs a secret or email passed in a real tool argument, including validation failures',async()=>{
  await call('find_products',{question:`${secret} ${email}`});
  const invalid=await call('list_orders',{limit:26,privateData:`${secret} ${email}`});
  const body=await invalid.json<{error?:unknown;result?:{isError?:boolean}}>();
  expect(Boolean(body.error||body.result?.isError)).toBe(true);
  expect(tools()).toHaveLength(2);expect(tools()[1]).toMatchObject({result:'error',errorType:body.error?'ValidationError':'ToolError'});
  noPrivateData();
});
it('logs only the type of a driver error, never its canary message or stack',async()=>{
  // Fault injection only: real auth, runtime bindings and local PG connection remain.
  vi.spyOn(Client.prototype,'query').mockImplementationOnce((()=>Promise.reject(new TypeError(`${secret} ${email}`))) as never);
  const response=await call('get_order',{orderId:701});
  expect((await response.json<{result:{isError:boolean}}>()).result.isError).toBe(true);
  expect(tools()).toHaveLength(1);expect(tools()[0]).toMatchObject({result:'error',errorType:'TypeError'});
  noPrivateData();
});
it('covers all 31 tool names at the HTTP scope-denial gate',async()=>{
  const narrow=await token('user-a',org,{scope:'mcp:tools'});
  for(const name of Object.keys(toolScopes))expect((await call(name,{},narrow)).status).toBe(403);
  expect(tools()).toHaveLength(31);
  expect(tools().map(row=>row.tool).sort()).toEqual(Object.keys(toolScopes).sort());
  expect(tools().every(row=>row.errorType==='PermissionError'&&row.result==='error')).toBe(true);
  noPrivateData();
});
it('records unauthenticated attempts with null identities and never echoes an unknown tool name',async()=>{
  await request('tools/call',{name:'get_order',arguments:{orderId:701}},null);
  expect(tools()[0]).toMatchObject({userId:null,companyId:null,result:'error',errorType:'AuthenticationError'});
  await call(secret,{});
  expect(tools()[1].tool).toBe('unknown');noPrivateData();
});
it('uses the real tracing API while preserving results and sanitized failures',async()=>{
  const ctx=(await resolveTenant(env.AUTH_DB,'user-a',org))!;
  expect(await observeOperation('queue.send',ctx,async()=>42)).toBe(42);
  const failure=new TypeError(`${secret} ${email}`);
  await expect(observeOperation('workflow.create',ctx,async()=>{throw failure;})).rejects.toBe(failure);
  const badName=new Error(`${secret} ${email}`);badName.name=email;
  await observeTool(secret,async()=>{throw badName;});
  expect(tools()[0]).toMatchObject({tool:'unknown',result:'error',errorType:'Error'});
  noPrivateData();
});
it('sets a transaction-local application_name for the same request ID on the Neon leg',async()=>{
  const ctx=(await resolveTenant(env.AUTH_DB,'user-a',org))!;
  const name=await forTenant(ctx,async db=>(await db.query<{name:string}>("SELECT current_setting('application_name') AS name")).rows[0].name);
  expect(name).toBe('step18:'+ctx.requestId);
  expect(rows().some(row=>row.operation==='db.transaction'&&row.requestId===ctx.requestId)).toBe(true);
  noPrivateData();
});
it('does not buffer an event stream when a header incorrectly labels it as a tool call',async()=>{
  const response=await exports.default.fetch(new Request('http://localhost:8787/mcp',{
    method:'POST',headers:{'Content-Type':'application/json',Accept:'application/json, text/event-stream',
      Authorization:`Bearer ${await token('user-a',org)}`,'MCP-Protocol-Version':'2026-07-28','Mcp-Method':'tools/call'},
    body:JSON.stringify({jsonrpc:'2.0',id:1,method:'events/stream',params:{name:'order.created',heartbeatMs:1000,
      _meta:{'io.modelcontextprotocol/protocolVersion':'2026-07-28','io.modelcontextprotocol/clientInfo':{name:'observability-test',version:'1'},'io.modelcontextprotocol/clientCapabilities':{}}}}),
  }));
  expect(response.headers.get('Content-Type')).toContain('text/event-stream');
  await response.body!.cancel();expect(tools()).toHaveLength(0);noPrivateData();
});
