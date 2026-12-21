import {beforeAll, expect, it, vi} from 'vitest';
import { env, exports } from 'cloudflare:workers';
import { setupAuthFor, token, request } from './fixtures';
import { tenantContext, tenantKey, resolveTenant } from '../src/tenant';
import { forTenant, billingRoute } from '../src/postgres';
import { checkout, webhook } from '../src/stripe';
import { entitlement } from '../src/billing';
import { startImport, consumeImport, importStatus, parseCsv } from '../src/imports';
import { withRun } from '../src/reports';
import { TASK_EXTENSION } from '../src/tasks';

const orgs = ['member','isolate','other','duplicate','stale','race','queued','usage','signed','report','dedicated','tie','admin','limits','task','listed','checkout','reportjob','resume'].map(n=>'bill-'+n);
const settings = {
  STRIPE_SECRET_KEY:['sk','test',crypto.randomUUID().replaceAll('-','')].join('_'),
  STRIPE_WEBHOOK_SECRET:crypto.randomUUID(),STRIPE_PRO_PRICE_ID:'price_localPro',STRIPE_TEAM_PRICE_ID:'price_localTeam',
  BETTER_AUTH_URL:'http://localhost:8787'
};
const actor = async (name:string,user='user-a') => (await resolveTenant(env.AUTH_DB,user,'bill-'+name))!;
const read = async (name:string) => forTenant(await actor(name),entitlement);
const meter = (name:string) => env.COMPANY_USAGE.getByName(tenantKey({orgId:'bill-'+name}));
const mockSend = (name:string) => vi.fn(async () => Response.json({
  livemode:false,id:'cs_test_'+name,url:'https://checkout.stripe.com/c/pay/'+name,expires_at:Math.floor(Date.now()/1000)+3600
}));
async function open(name:string) {
  const send = mockSend(name);
  await checkout(await actor(name),'pro',settings,send as typeof fetch);
  expect(send).toHaveBeenCalledOnce();
  expect((await read(name)).plan).toBe('free');
}
function event(name:string,kind='completed',created=100,price='price_localTeam') {
  const session = kind==='completed';
  return {id:'evt_'+name+'_'+kind+'_'+created,livemode:false,created,
    type:session ? 'checkout.session.completed' : 'customer.subscription.'+kind,
    data:{object:{id:session?'cs_test_'+name:'sub_'+name,subscription:'sub_'+name,livemode:false,
      metadata:{orgId:'bill-other',plan:'team'},payment_status:'paid',mode:'subscription',
      status:kind==='deleted'?'canceled':'active',items:{data:[{price:{id:price}}]}}}};
}
async function signed(value:unknown,alter='',age=0) {
  const body = JSON.stringify(value,null,2)+'\n';
  const stamp = Math.floor(Date.now()/1000)-age;
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw',enc.encode(settings.STRIPE_WEBHOOK_SECRET),{name:'HMAC',hash:'SHA-256'},false,['sign']);
  const signature = await crypto.subtle.sign('HMAC',key,enc.encode(stamp+'.'+body));
  const hex = Array.from(new Uint8Array(signature),v=>v.toString(16).padStart(2,'0')).join('');
  return new Request('http://localhost:8787/stripe',{method:'POST',headers:{'Stripe-Signature':'t='+stamp+',v1='+hex},body:body+alter});
}
async function deliver(value:unknown) {
  const response = await webhook(await signed(value),settings,async()=>{throw Error('Unexpected API request');});
  expect(response.status).toBe(200);
}
async function activate(name:string) { await open(name); await deliver(event(name)); }
type Result = {isError?:boolean;content?:{text:string}[];structuredContent?:{used:number;plan?:string};
  resultType?:string;requestState?:string;inputRequests?:Record<string,{params:{message:string;mode:string;url?:string}}>};
async function call(name:string, tool:string, args:object={}, caps:Record<string,unknown>={}, user='user-a',extra:object={}) {
  const response = await request('tools/call',{name:tool,arguments:args,...extra},await token(user,'bill-'+name),caps);
  expect(response.status).toBe(200);
  const rpc = await response.json<{result:Result;error?:unknown}>();
  expect(rpc.error).toBeUndefined();
  return rpc.result;
}
beforeAll(async()=>{
  await setupAuthFor(orgs);
  await env.AUTH_DB.prepare("UPDATE tenants SET tier='enterprise',database_binding='HYPERDRIVE_ENTERPRISE' WHERE org_id='bill-dedicated'").run();
});

const origin = settings.BETTER_AUTH_URL;
const billingURL = origin+'/billing';
const billingLink = 'Open this link outside the chat: '+billingURL;
const visit = (path:string,headers:Record<string,string>={},method='GET') =>
  exports.default.fetch(new Request(origin+path,{method,headers,redirect:'manual',
    ...(method==='POST' ? {body:new URLSearchParams({plan:'pro'})} : {})}));

it('redirects a signed-out GET without Origin through sign-in and back to billing',async()=>{
  const response=await visit('/billing');
  expect(response.status).toBe(303);
  expect(response.headers.get('Location')).toBe(origin+'/sign-in?billing=1');
  const signin=await visit('/sign-in?billing=1',{Origin:'null','Sec-Fetch-Mode':'navigate'});
  expect(signin.status).toBe(200);
  expect(await signin.text()).toContain("params.get('billing') === '1') location.assign('/billing')");
});
it('allows a link from chat but grants no foreign CORS access or origin bypass on other routes',async()=>{
  const headers={Origin:'https://chatgpt.com',Referer:'https://chatgpt.com/','Sec-Fetch-Site':'cross-site','Sec-Fetch-Mode':'navigate'};
  const response=await visit('/billing',headers);
  expect(response.status).toBe(303);
  expect(response.headers.has('Access-Control-Allow-Origin')).toBe(false);
  for (const [path,method,mode] of [
    ['/billing','GET','cors'],['/billing','OPTIONS','navigate'],
    ['/mcp','GET','navigate'],['/sign-in','GET','navigate']
  ]) {
    const denied=await visit(path,{...headers,'Sec-Fetch-Mode':mode},method);
    expect(denied.status).toBe(403);
    expect(await denied.text()).toBe('403 Forbidden origin');
  }
});
it.each(['https://chatgpt.com','null','http://localhost:6274',''])('rejects billing POST with untrusted or missing Origin (%s)',async value=>{
  const response=await visit('/billing',value?{Origin:value}:{},'POST');
  expect(response.status).toBe(403);
  expect(await response.text()).toBe('403 Forbidden origin');
});
it('shows billing to a signed-in admin and refuses GET and POST after demotion',async()=>{
  const signup=await exports.default.fetch(new Request(origin+'/api/auth/sign-up/email',{
    method:'POST',headers:{Origin:origin,'Content-Type':'application/json','CF-Connecting-IP':'198.51.100.30'},
    body:JSON.stringify({name:'Billing visitor',email:'billing-visitor@example.test',password:crypto.randomUUID()})
  }));
  expect(signup.status).toBe(200);
  const {user}=await signup.json<{user:{id:string}}>();
  const Cookie=signup.headers.getSetCookie().map(v=>v.split(';',1)[0]).join('; ');
  const visits:Record<string,string>[]=[{Cookie},{Cookie,Origin:'https://chatgpt.com','Sec-Fetch-Mode':'navigate'}];
  for (const headers of visits) {
    const page=await visit('/billing',headers);
    expect(page.status).toBe(200);
    expect(page.headers.has('Access-Control-Allow-Origin')).toBe(false);
    expect(page.headers.get('Referrer-Policy')).toBe('same-origin');
    expect(await page.text()).toContain('Pro · $19/month');
  }
  const denied=await visit('/billing',{Cookie,Origin:'https://chatgpt.com'},'POST');
  expect(denied.status).toBe(403);
  expect(await denied.text()).toBe('403 Forbidden origin');
  await env.AUTH_DB.prepare("UPDATE member SET role='member' WHERE userId=?").bind(user.id).run();
  for (const method of ['GET','POST']) {
    const response=await visit('/billing',{Cookie,Origin:origin},method);
    expect(response.status).toBe(403);
    expect(await response.text()).toBe('Sign in as a company admin.');
  }
});
it('offers a plain public billing link without starting Checkout when URL elicitation is unavailable',async()=>{
  const result=await call('admin','upgrade_plan',{plan:'pro'});
  expect(result.structuredContent).toEqual({status:'open',url:billingURL});
  expect(result.content?.[0].text.split('\n').at(-1)).toBe(billingLink);
});
it('keeps pending status and the plain billing link after a cancelled URL prompt',async()=>{
  const result=await call('admin','upgrade_plan',{plan:'pro'},{elicitation:{url:{}}},'user-a',
    {inputResponses:{payment:{action:'cancel'}}});
  expect(result.structuredContent).toEqual({status:'pending'});
  expect(result.content?.[0].text.split('\n')).toContain(billingLink);
  expect(result.content?.[0].text).toContain('Payment is not confirmed here.');
});
it('resumes the stored same-plan session without selling another subscription',async()=>{
  const admin=await actor('resume');
  await open('resume');
  const url='https://checkout.stripe.com/c/pay/resumed';
  const send=vi.fn(async()=>Response.json({id:'cs_test_resume',livemode:false,mode:'subscription',status:'open',url}));
  await expect(checkout(admin,'team',settings,send as typeof fetch)).rejects.toThrow('Checkout pending');
  expect(send).not.toHaveBeenCalled();
  expect(await checkout(admin,'pro',settings,send as typeof fetch)).toBe(url);
  expect(send).toHaveBeenCalledOnce();
  expect(send).toHaveBeenCalledWith('https://api.stripe.com/v1/checkout/sessions/cs_test_resume',expect.objectContaining({method:'GET'}));
  await forTenant(admin,async db=>expect((await db.query('SELECT session_id FROM sales.billing_sessions')).rows).toEqual([{session_id:'cs_test_resume'}]));
  for(const invalid of [{id:'cs_test_other'},{status:'complete'},{livemode:true},{url:'https://example.test/'}]){
    const mock=async()=>Response.json({id:'cs_test_resume',livemode:false,mode:'subscription',status:'open',url,...invalid});
    await expect(checkout(admin,'pro',settings,mock)).rejects.toThrow();
  }
});
it('refuses a member before creating a session, including direct calls',async()=>{
  const send = mockSend('member');
  await expect(checkout(await actor('member','user-b'),'pro',settings,send as typeof fetch)).rejects.toThrow(/admin/);
  expect(send).not.toHaveBeenCalled();
  const result = await call('member','upgrade_plan',{plan:'pro'},{},'user-b');
  expect(result.isError).toBe(true);
  expect(result.content?.[0].text).toMatch(/403.*admin/);
});
it('ignores metadata naming B and stores payment only for A under forced RLS',async()=>{
  await activate('isolate');
  expect(await read('isolate')).toEqual({plan:'pro',version:1});
  expect(await read('other')).toEqual({plan:'free',version:0});
  await forTenant(await actor('other'),async db=>{
    for (const table of ['billing_sessions','billing_events','billing_plans']) {
      expect((await db.query("SELECT * FROM sales."+table+" WHERE org_id='bill-isolate'")).rowCount).toBe(0);
    }
  });
});
it('routes a dedicated database session through the same narrow lookup',async()=>{
  await activate('dedicated');
  expect((await billingRoute('cs_test_dedicated'))?.binding).toBe('HYPERDRIVE_ENTERPRISE');
  expect((await read('dedicated')).plan).toBe('pro');
});
it('records and applies a repeated event only once',async()=>{
  await activate('duplicate');
  await deliver(event('duplicate'));
  expect((await read('duplicate')).version).toBe(1);
  await forTenant(await actor('duplicate'),async db=>expect((await db.query('SELECT * FROM sales.billing_events')).rowCount).toBe(1));
});
it('applies subscription updates and ignores stale events and late revival',async()=>{
  await activate('stale');
  await deliver(event('stale','updated',200));
  await deliver(event('stale','deleted',150));
  expect(await read('stale')).toEqual({plan:'team',version:2});
  await deliver(event('stale','deleted',300));
  await deliver(event('stale','updated',400));
  expect(await read('stale')).toEqual({plan:'free',version:3});
});
it('pins Stripe-Version on Checkout creation and same-second subscription reads', async () => {
  const requests: Array<[string | undefined, string | null]> = [];
  const send: typeof fetch = async (_url, init) => {
    requests.push([init?.method, new Headers(init?.headers).get('Stripe-Version')]);
    if (init?.method === 'POST') return mockSend('checkout')();
    return Response.json(event('checkout','updated').data.object);
  };
  await checkout(await actor('checkout'),'pro',settings,send);
  await deliver(event('checkout'));
  const result = await webhook(await signed(event('checkout','updated')),settings,send);
  expect(result.status).toBe(200);
  expect(requests).toEqual([['POST','2026-12-16.endive'],['GET','2026-12-16.endive']]);
});

it('resolves same-second subscription changes against a mock canonical subscription',async()=>{
  await activate('tie');
  const get = vi.fn(async()=>Response.json(event('tie','updated').data.object));
  expect((await webhook(await signed(event('tie','updated',100,'price_localPro')),settings,get as typeof fetch)).status).toBe(200);
  expect(get).toHaveBeenCalledOnce();
  expect((await read('tie')).plan).toBe('team');
});
it('rejects raw body changes, expired signatures and signed live events',async()=>{
  await open('signed');
  for (const req of [await signed(event('signed'),' '),await signed(event('signed'),'',600),await signed({...event('signed'),livemode:true})])
    expect((await webhook(req,settings)).status).toBe(400);
  expect((await read('signed')).plan).toBe('free');
  expect((await exports.default.fetch(await signed(event('signed'),' '))).status).toBe(400);
  await deliver(event('signed'));
  expect((await read('signed')).plan).toBe('pro');
});
it('twenty concurrent tool calls share the last three units without overspending',async()=>{
  await meter('race').admit('prior',47,50);
  const calls = await Promise.all(Array.from({length:20},(_,i)=>call('race','view_draft',{},{},i%2?'user-a':'user-b')));
  expect(calls.filter(r=>!r.isError && r.structuredContent)).toHaveLength(3);
  expect(calls.filter(r=>r.isError && r.content?.[0].text.includes('50 of 50'))).toHaveLength(17);
  expect((await call('race','get_my_plan')).structuredContent?.used).toBe(50);
},90000);
it('cancellation stops a queued import before any order write',async()=>{
  await activate('queued');
  const ctx = await actor('queued');
  const csv='customer_id,ordered_on,product_id,quantity\n902,2026-01-01,902,1';
  const {importId} = await tenantContext.run(ctx,()=>startImport(csv));
  await deliver(event('queued','deleted',101));
  await consumeImport({tenant:{orgId:ctx.orgId,userId:ctx.userId,requestId:ctx.requestId},importId,rows:parseCsv(csv)});
  const result = await tenantContext.run(ctx,()=>importStatus(importId));
  expect(result).toMatchObject({refused:true,finished:true,rowsDone:0,rowsFailed:1});
  expect(result.reason).toMatch(/cancelled/);
});
it('refuses the next report step after effective cancellation, during publication',async()=>{
  await activate('reportjob');
  const ctx=await actor('reportjob'),runId=crypto.randomUUID();
  await forTenant(ctx,async(db,org)=>{await db.query('INSERT INTO sales.report_runs(org_id,run_id,user_id,year,months,billing_version) VALUES ($1,$2,$3,2026,12,1)',[org,runId,ctx.userId]);},'write');
  await deliver(event('reportjob','deleted',120));
  const work=vi.fn(async()=>true);
  await expect(withRun({...ctx,months:12,runId},'publish',work,false)).rejects.toThrow(/entitlement/);
  expect(work).not.toHaveBeenCalled();
});
it('isolates company usage and refuses duplicate operation IDs',async()=>{
  expect((await meter('usage').admit('same',10,50)).used).toBe(10);
  expect(await meter('usage').admit('same',10,50)).toMatchObject({used:10,duplicate:true,allowed:false});
  expect((await call('usage','get_my_plan')).structuredContent?.used).toBe(10);
  expect((await call('other','get_my_plan')).structuredContent?.used).toBe(0);
});
it('checks costly reports in both the normal and Tasks paths before admission',async()=>{
  for (const [org,name,caps] of [['report','start_sales_report',{}],['task','generate_sales_report',{extensions:{[TASK_EXTENSION]:{}}}]] as const) {
    const pending = await call(org,name,{year:2026},{...caps,elicitation:{form:{}}});
    expect(pending.resultType).toBe('input_required');
    expect(pending.inputRequests?.confirm.params.message).toMatch(/12 of 50/);
    expect(pending.requestState).toBeTruthy();
    expect((await call(org,'get_my_plan')).structuredContent?.used).toBe(0);
    const fallback = await call(org,name,{year:2026},caps);
    expect(fallback.content?.[0].text).toContain('confirmationToken');
  }
});
it('keeps usage inspection available and supplies the external recovery link at quota',async()=>{
  await meter('limits').admit('prior',50,50);
  const blocked = await call('limits','view_draft');
  expect(blocked.content?.[0].text).toMatch(/50 of 50.*reset.*Z.*\/billing/);
  expect((await call('limits','get_my_plan')).structuredContent).toMatchObject({used:50,plan:'free'});
});
it('refuses non-test credentials before any provider request',async()=>{
  const send = mockSend('admin');
  await expect(checkout(await actor('admin'),'pro',{...settings,STRIPE_SECRET_KEY:'invalid'},send as typeof fetch)).rejects.toThrow(/test mode/);
  expect(send).not.toHaveBeenCalled();
});
