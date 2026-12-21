import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { env, exports } from 'cloudflare:workers';
import { Client } from 'pg';
import { setupAuthFor, request, token } from './fixtures';
import { observeOperation, observeTool } from '../src/observability';
import { resolveTenant } from '../src/tenant';
import { forTenant } from '../src/postgres';
import { toolScopes } from '../src/permissions';
import { bindConfirmation, operationContext } from '../src/confirmation';
import { tenantContext } from '../src/tenant';
import { createRequestStateCodec, type ServerContext } from '@modelcontextprotocol/server';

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
const report='start_sales_report', args={year:2023}, form={elicitation:{form:{}}};
const accepted=(confirmation:string)=>({confirm:{action:'accept',content:{confirmation}}});
const refusal='Confirmation refused: state or typed response is missing, changed, expired, already used, or belongs to another user/company. Start a new confirmation; no action was performed.';
async function reportCall(extra:object={},fields:object={},caps:object=form,bearer?:string) {
  const response=await request('tools/call',{name:report,arguments:{...args,...fields},...extra},
    bearer??await token('user-a',org),{...caps});
  return response.json<{error?:{code:number};result?:{requestState?:string;content?:{text:string}[];structuredContent?:{runId:string}}}>();
}
async function initial() {
  const {result}=await reportCall();
  expect(!!result?.requestState).toBe(true);
  return result!.requestState!;
}
async function units() {
  const response=await call('get_my_plan');
  return (await response.json<{result:{structuredContent:{used:number}}}>()).result.structuredContent.used;
}
const lastFacts=()=>tools().at(-1)?.confirmation;
it.each([
  ['missing_state',{inputResponses:accepted('RUN')}],
  ['missing_answer',{}],
  ['wrong_response_key',{inputResponses:{[secret]:{action:'accept'}}}],
  ['wrong_response_key',{inputResponses:{[secret]:accepted('RUN').confirm}}],
  ['wrong_action',{inputResponses:{confirm:{action:'decline'}}}],
  ['wrong_action',{inputResponses:{confirm:{action:'decline',content:{confirmation:'RUN'}}}}],
  ['wrong_action',{inputResponses:{confirm:{action:'cancel',content:{confirmation:'RUN'}}}}],
  ['invalid_answer_shape',{inputResponses:{confirm:{result:accepted('RUN').confirm}}}],
  ['word_mismatch',{inputResponses:accepted('"RUN"')}],
  ['word_mismatch',{inputResponses:accepted('RUN now')}],
  ['word_mismatch',{inputResponses:accepted('')}],
  ['mixed_mechanisms',{inputResponses:accepted('RUN')}]
] as const)('records %s without charging or changing the refusal',async(reason,extra)=>{
  const state=await initial();
  const result=await reportCall({...reason!=='missing_state' && {requestState:state},...extra},
    reason==='mixed_mechanisms'?{confirmationToken:state}:{});
  expect(result.result?.content?.[0].text===refusal).toBe(true);
  expect(lastFacts()).toMatchObject({reason});
  expect(await units()).toBe(0);
  noPrivateData();
});
it.each([
  ['answer', {action:'accept',extra:true,content:{confirmation:'RUN'}},1,0],
  ['content', {action:'accept',content:{confirmation:'RUN',extra:true}},0,1],
  ['both', {action:'accept',[secret]:email,content:{confirmation:'RUN',[email]:secret,extra:true}},1,2]
] as const)('ignores metadata on %s and admits RUN exactly once',async(_,confirm,answerExtraKeyCount,contentExtraKeyCount)=>{
  const requestState=await initial(), bearer=await token('user-a',org);
  const retry={requestState,inputResponses:{confirm}};
  expect(!!(await reportCall(retry,{},form,bearer)).result?.structuredContent?.runId).toBe(true);
  expect(lastFacts()).toEqual({reason:null,hasRequestState:true,hasInputResponses:true,
    responseKeys:['confirm'],responseKeyCount:1,action:'accept',typedLength:3,matchesRun:true,
    answerExtraKeyCount,contentExtraKeyCount,confirmationType:'string'});
  expect(await units()).toBe(12);
  expect((await reportCall(retry)).result?.content?.[0].text===refusal).toBe(true);
  expect(lastFacts()).toMatchObject({reason:'nonce_reused'});
  expect(await units()).toBe(12);
  for (const value of [requestState,bearer,'RUN','"extra"']) expect(lines.join('\n').includes(value)).toBe(false);
  noPrivateData();
});
it.each([
  ['number',{confirmation:123},0],
  ['object',{confirmation:{[secret]:'RUN'}},0],
  ['other',{confirmation:false},0],
  ['other',{confirmation:null},0],
  ['other',{},0],
  ['other',{[secret]:'RUN'},1]
] as const)('rejects missing or invalid confirmation (%s) without charging',async(confirmationType,content,contentExtraKeyCount)=>{
  const requestState=await initial();
  const result=await reportCall({requestState,inputResponses:{confirm:{action:'accept',content}}});
  expect(result.result?.content?.[0].text===refusal).toBe(true);
  expect(lastFacts()).toMatchObject({reason:'invalid_answer_shape',confirmationType,contentExtraKeyCount,
    answerExtraKeyCount:0,typedLength:0,matchesRun:false});
  expect(await units()).toBe(0);
  noPrivateData();
});
it('accepts spaced lowercase RUN once, charges 12 and records nonce_reused on replay',async()=>{
  const extra={requestState:await initial(),inputResponses:accepted(' run ')};
  expect(!!(await reportCall(extra)).result?.structuredContent?.runId).toBe(true);
  expect(lastFacts()).toEqual({reason:null,hasRequestState:true,hasInputResponses:true,
    responseKeys:['confirm'],responseKeyCount:1,action:'accept',typedLength:5,matchesRun:true,
    answerExtraKeyCount:0,contentExtraKeyCount:0,confirmationType:'string'});
  expect((await reportCall(extra)).result?.content?.[0].text===refusal).toBe(true);
  expect(lastFacts()).toMatchObject({reason:'nonce_reused'});
  expect(await units()).toBe(12);
});
it.each(['expired','quote_changed','token_invalid'])('diagnoses %s with a signed report retry',async reason=>{
  const actor=(await resolveTenant(env.AUTH_DB,'user-a',org))!;
  const ctx={mcpReq:{method:'tools/call'}} as ServerContext;
  const state=await tenantContext.run(actor,()=>operationContext.run({method:'tools/call',name:report,arguments:args},
    ()=>createRequestStateCodec({key:env.REQUEST_STATE_HMAC_KEY,ttlSeconds:reason==='expired'?-2:120,bind:bindConfirmation})
      .mint({nonce:crypto.randomUUID(),expiresAt:Date.now()+90000,target:'obsolete'},ctx)));
  const rpc=await reportCall({requestState:reason==='token_invalid'?state+'x':state,inputResponses:accepted('RUN')});
  if (reason==='quote_changed') expect(rpc.result?.content?.[0].text===refusal).toBe(true);
  else expect(rpc.error?.code).toBe(-32602);
  expect(lastFacts()).toMatchObject({reason});
  expect(await units()).toBe(0);
});
it('records verification_failed without exposing an unexpected verifier exception',async()=>{
  const state=await initial(), bearer=await token('user-a',org);
  const verify=crypto.subtle.verify.bind(crypto.subtle);
  const spy=vi.spyOn(crypto.subtle,'verify').mockImplementation((algorithm,...rest)=>{
    if (algorithm==='HMAC') throw new Error(secret);
    return verify(algorithm,...rest);
  });
  try {
    await reportCall({requestState:state,inputResponses:accepted('RUN')},{},form,bearer);
    expect(lastFacts()).toMatchObject({reason:'verification_failed'});
    noPrivateData();
  } finally { spy.mockRestore(); }
});
it('logs only bounded facts for native and fallback responses, never text, keys, state or tokens',async()=>{
  const bearer=await token('user-a',org), state=await initial(), typed='PRIVATE_TYPED_'+crypto.randomUUID();
  const other='PRIVATE_KEY_'+crypto.randomUUID();
  await reportCall({requestState:state,inputResponses:{...accepted(typed),[other]:{},another:{}}},{},form,bearer);
  expect(lastFacts()).toEqual({reason:'word_mismatch',hasRequestState:true,hasInputResponses:true,
    responseKeys:['confirm','other'],responseKeyCount:3,action:'accept',typedLength:typed.length,matchesRun:false,
    answerExtraKeyCount:0,contentExtraKeyCount:0,confirmationType:'string'});
  const fallback=await reportCall({},{},{},bearer);
  const {confirmationToken}=JSON.parse(fallback.result!.content![0].text);
  expect(typeof confirmationToken).toBe('string');
  await reportCall({},{confirmationToken,confirmationText:typed},{},bearer);
  expect(lastFacts()).toMatchObject({reason:'word_mismatch',hasRequestState:false,hasInputResponses:false,action:'other'});
  for (const value of [typed,other,bearer,state,confirmationToken]) expect(lines.join('\n').includes(value)).toBe(false);
  noPrivateData();
});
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
it('covers all 38 tool names at the HTTP scope-denial gate',async()=>{
  const narrow=await token('user-a',org,{scope:'mcp:tools'});
  for(const name of Object.keys(toolScopes))expect((await call(name,{},narrow)).status).toBe(403);
  expect(tools()).toHaveLength(38);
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
  expect(name).toBe('step20:'+ctx.requestId);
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
