import {beforeAll,beforeEach,expect,it} from 'vitest';
import {env} from 'cloudflare:workers';
import {runInDurableObject} from 'cloudflare:test';
import {setupAuth,token,request} from './fixtures';

let bearer:string;
beforeAll(async()=>{await setupAuth();bearer=await token();});
beforeEach(async()=>{
  const state=env.USER_STATE.getByName('org:company-1:user:user-a');
  await runInDurableObject(state,async(_,ctx)=>{await ctx.storage.delete('confirmations');});
});
const caps={elicitation:{form:{}}};
const args={orderId:'10000000-0000-4000-8000-000000000001'};
type Result={requestState?:string;resultType?:string;isError?:boolean;content:{text:string}[];
  inputRequests:{confirm:{params:{message:string}}}};
async function receive(extra={},capabilities:object=caps,fields={},name='receive_purchase_order') {
  const response=await request('tools/call',{name,arguments:{...args,...fields},...extra},bearer,{...capabilities});
  const body=await response.json<{result:Result;error?:unknown}>();
  expect(body.error).toBeUndefined();
  return body.result;
}
function expectNoWidget(result:unknown) {
  expect(result).not.toHaveProperty('_meta.ui');
  expect(result).not.toHaveProperty('_meta.ui/resourceUri');
  expect(result).not.toHaveProperty('_meta.openai/outputTemplate');
  expect(result).not.toHaveProperty('structuredContent');
}
function preview(result:Result) {
  expectNoWidget(result);
  expect(result.isError).not.toBe(true);
  const p=JSON.parse(result.content[0].text);
  expect(p.confirmationRequired).toBe(true);
  expect(p.message).toContain('add to stock: 4 x TAPE-01');
  expect(p.message).toContain('Only after the user says yes, call the same tool (receive_purchase_order) again');
  return {confirmationToken:p.confirmationToken,confirmationText:p.requiredText};
}

it('keeps all five write previews text-only at discovery and invocation',async()=>{
  const listing=await request('tools/list',{},bearer);
  const {result}=await listing.json<{result:{tools:{name:string;_meta?:unknown}[]}}>();
  const operationKey=crypto.randomUUID();
  const actions={
    create_purchase_order:{supplierId:'pack',operationKey,lines:[{productId:'box',quantity:1,costMinor:125}]},
    cancel_purchase_order:args,
    receive_purchase_order:args,
    adjust_stock:{productId:'box',delta:1,reason:'count',operationKey},
    save_draft_line:{supplierId:'pack',productId:'box',quantity:1,revision:null,operationKey},
  };
  for(const [name,input] of Object.entries(actions)) {
    const tool=result.tools.find(t=>t.name===name);
    expect(tool).toBeDefined();
    expectNoWidget(tool);
    const response=await request('tools/call',{name,arguments:input},bearer);
    const body=await response.json<{result:Result}>();
    expectNoWidget(body.result);
    expect(body.result.content).toEqual([{type:'text',text:expect.any(String)}]);
    expect(JSON.parse(body.result.content[0].text).confirmationRequired).toBe(true);
  }
});

it('retires an explicitly declined form without offering another challenge',async()=>{
  const first=await receive();
  expect(first.resultType).toBe('input_required');
  expectNoWidget(first);
  const requestState=first.requestState;
  const confirmation=first.inputRequests.confirm.params.message.match(/CONFIRM-[a-f0-9]{8}/)?.[0];
  const declined=await receive({requestState,inputResponses:{confirm:{action:'decline'}}});
  expect(declined.isError).toBe(true);
  expect(declined.content[0].text).toMatch(/declined/);
  expect(declined.content[0].text).not.toContain('confirmationToken');
  expect((await receive({requestState,inputResponses:{confirm:{action:'accept',content:{confirmation}}}})).isError).toBe(true);
});

it('returns a preview when a native continuation has no answer',async()=>{
  const first=await receive();
  expect(first.resultType).toBe('input_required');
  preview(await receive({requestState:first.requestState,inputResponses:{}}));
});

it('switches a silently dropped prompt to a preview on identical retry',async()=>{
  const first=await receive();
  expect(first.resultType).toBe('input_required');
  preview(await receive());
  expect((await receive({requestState:first.requestState,inputResponses:{confirm:{action:'decline'}}})).isError).toBe(true);
});

it('previews unsupported clients and rejects token, tool and challenge tampering',async()=>{
  for(const capability of [{},{elicitation:{}},{elicitation:{url:{}}}]) {
    preview(await receive({},capability,{confirmationText:'',confirmationToken:''}));
  }
  const p=preview(await receive({},{}));
  expect((await receive({},{},{...p,confirmationToken:p.confirmationToken+'X'})).isError).toBe(true);
  expect((await receive({},{},{...p,confirmationText:'wrong'})).isError).toBe(true);
  expect((await receive({},{},p,'cancel_purchase_order')).isError).toBe(true);
});

it('expires a preview before it can execute',async()=>{
  const p=preview(await receive({},{}));
  const state=env.USER_STATE.getByName('org:company-1:user:user-a');
  await runInDurableObject(state,async(_,ctx)=>{
    const pending=await ctx.storage.get<Record<string,{expires:number}>>('confirmations');
    expect(pending).toBeDefined();
    for(const item of Object.values(pending!)) item.expires=Date.now()-1;
    await ctx.storage.put('confirmations',pending!);
  });
  expect((await receive({},{},p)).isError).toBe(true);
});

it.each([{error:{code:-32603,message:'failed'}},{error:{code:-32001,message:'timeout'}},{action:'cancel'},{action:'accept'}])(
  'requires fresh approval when a form fails or is dismissed (%j)',async confirm=>{
    const first=await receive();
    expect(first.resultType).toBe('input_required');
    preview(await receive({requestState:first.requestState,inputResponses:{confirm}}));
  });

it('consumes a challenge only once under concurrent approval',async()=>{
  const state=env.USER_STATE.getByName('org:company-1:user:user-a');
  await state.beginConfirmation('action','nonce',false);
  const attempts=await Promise.all([state.consumeConfirmation('action','nonce'),state.consumeConfirmation('action','nonce')]);
  expect(attempts.sort()).toEqual([false,true]);
});
