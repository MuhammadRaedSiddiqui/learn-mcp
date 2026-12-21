import {beforeAll, expect, it} from 'vitest';
import {env} from 'cloudflare:workers';
import {request,setupAuthFor,token} from './fixtures';
import {resolveTenant} from '../src/tenant';
import {forTenant} from '../src/postgres';
import {layout, screen} from '../src/dashboard-schema';

const a='dashboard-a', b='dashboard-b';
const quarter={from:'2025-01-01',to:'2025-03-31'};
const current={from:'2025-04-01',to:'2025-06-30'};
const importA=crypto.randomUUID(),importB=crypto.randomUUID(),privateImport=crypto.randomUUID();
const runA=crypto.randomUUID(),runB=crypto.randomUUID();
beforeAll(async()=>{
  await setupAuthFor([a,b]);
  for(const org of [a,b]){
    const ctx=(await resolveTenant(env.AUTH_DB,'user-a',org))!;
    await forTenant(ctx,async db=>{
      if(org===a){
        await db.query("INSERT INTO sales.orders VALUES ($1,4,1,'2025-03-02'),($1,5,1,'2025-04-01')",[org]);
        await db.query("INSERT INTO sales.order_items VALUES ($1,4,1,1,1,10),($1,5,1,1,1,101)",[org]);
      }
      for (const [id,user] of org===a?[[importA,'user-a'],[privateImport,'user-b']]:[[importB,'user-a']]){
        await db.query("INSERT INTO sales.imports(org_id,import_id,user_id,total_rows) VALUES ($1,$2,$3,1)",[org,id,user]);
        await db.query("INSERT INTO sales.import_rows(org_id,import_id,row_number) VALUES ($1,$2,1)",[org,id]);
      }
      await db.query("INSERT INTO sales.report_runs(org_id,run_id,user_id,year,status) VALUES ($1,$2,'user-a',2025,'running')",[org,org===a?runA:runB]);
    },'write');
  }
});
type Result={isError?:boolean;content?:{text:string}[];structuredContent?:Record<string,unknown>};
async function call(name:string,args:Record<string,unknown>,org=a,user='user-a'){
  const res=await request('tools/call',{name,arguments:args},await token(user,org));
  expect(res.status).toBe(200);
  return (await res.json<{result?:Result;error?:unknown}>());
}
async function ok(name:string,args:Record<string,unknown>,org=a,user='user-a'){
  const body=await call(name,args,org,user);
  expect(body.error).toBeUndefined();
  expect(body.result?.isError,JSON.stringify(body.result?.content)).not.toBe(true);
  expect(body.result?.structuredContent).toBeDefined();
  if(org===a){
    for(const marker of ['Company B',importB,runB,'900.00'])expect(JSON.stringify(body)).not.toContain(marker);
  }
  return body.result!.structuredContent!;
}
it('1 and 10: verified quarter and monthly review totals, ordered composition, bounded aggregates',async()=>{
  const widgets=['form','kpi','chart','report','table'];
  const sales=screen.parse(await ok('get_sales_overview',{...quarter,widgets}));
  expect(sales.panels.map(p=>p.type)).toEqual(widgets);
  expect(sales.panels[1].rows.map(r=>r.value)).toEqual(['100.00','4']);
  expect(sales.panels[2].rows).toHaveLength(3);
  expect(JSON.stringify(sales)).not.toMatch(/customerId|orderId|Amina/);
  const other=screen.parse(await ok('get_sales_overview',quarter,b));
  expect(other.panels[0].rows[0].value).toBe('900.00');
  const review=screen.parse(await ok('get_sales_overview',{...quarter,to:'2025-01-31',widgets:['kpi','chart','report']}));
  expect(review.panels[0].rows[0].value).toBe('45.00');
  expect((await ok('get_report_status',{runId:runA})).status).toBe('running');
  const foreign=await call('get_report_status',{runId:runB});
  expect(foreign.result?.isError).toBe(true);
  expect(foreign).toEqual(await call('get_report_status',{runId:crypto.randomUUID()}));
});
it('2: estimate uses only three prior months, never another tenant or actuals',async()=>{
  const view=screen.parse(await ok('get_sales_forecast',current));
  expect(view.panels[0].title).toMatch(/Reconstructed estimate/);
  expect(view.panels[1].rows.map(r=>r.value)).toEqual(['100.00','101.00']);
  const missing=screen.parse(await ok('get_sales_forecast',current,b));
  expect(missing.panels[0].note).toContain('insufficient history');
  expect(missing.panels[1].rows.map(r=>r.label)).toEqual(['Actual']);
  expect((await call('get_sales_forecast',{...quarter,to:'2025-02-28'})).result?.isError).toBe(true);
});
// Four units each. The lower product ID wins the tie, while Gadget leads on revenue.
it.each([['units','Widget','4'],['revenue','Gadget','60.00']])('3 and 6: rank by %s within company',async(metric,label,value)=>{
  const args={...quarter,metric,limit:1};
  const ranked=screen.parse(await ok('get_product_performance',args));
  expect(ranked.panels[1].rows).toEqual([{label,value}]);
  expect(JSON.stringify(await ok('get_product_performance',args,b))).toContain('Company B product');
});
it('4: customers and 7: filter form and table stay scoped despite matching IDs',async()=>{
  const customers={...quarter,groupBy:'customer'};
  expect(JSON.stringify(await ok('get_sales_summary',customers))).toContain('Amina');
  expect(JSON.stringify(await ok('get_sales_summary',customers,b))).toContain('Company B customer');
  const filter={customerId:1,...quarter};
  expect((await ok('list_orders',filter)).orders).toHaveLength(3);
  expect((await ok('list_orders',filter,b)).orders).toHaveLength(1);
  expect((await ok('list_orders',{customerId:77})).orders).toEqual([]);
});
it('5: calendar month comparison excludes the other company',async()=>{
  const input={from:'2025-02-01',to:'2025-02-28'};
  const view=screen.parse(await ok('compare_sales_periods',input));
  expect(view.panels[1].rows.map(r=>r.value)).toEqual(['45.00','45.00']);
  expect(screen.parse(await ok('compare_sales_periods',input,b)).panels[0].rows[0].value).toBe('-900.00');
});
it('8 and 9: isolate draft and pending rows by BOTH user and company',async()=>{
  for(const [org,quantity] of [[a,3],[b,89]] as const){
    await ok('add_to_draft',{customerId:1,orderedOn:'2025-03-15',items:[{productId:1,quantity}]},org);
    expect((await ok('view_draft',{},org)).draft).toMatchObject({items:[{quantity}]});
    const combined=screen.parse(await ok('list_my_imports',{},org));
    expect(combined.panels[0].rows).toEqual([{label:org===a?importA:importB,value:'1 pending'}]);
    expect(combined.panels[1].rows[0].value).toBe(String(quantity));
  }
  expect((await ok('view_draft',{},a,'user-b')).draft).toBeNull();
  expect(JSON.stringify(await ok('list_my_imports',{},a,'user-b'))).not.toContain(importA);
  expect((await call('submit_draft',{})).result?.content?.[0].text).toContain('confirmationRequired');
  for(const scope of ['mcp:tools sales:read','mcp:tools imports:read']){
    const res=await request('tools/call',{name:'list_my_imports',arguments:{}},await token('user-a',a,{scope}));
    expect(res.status).toBe(403);
  }
});
it('refuses injected identities and unsupported layout with no structured payload',async()=>{
  const invalid=await call('get_sales_overview',{...quarter,widgets:['iframe']});
  expect(invalid.result?.content?.[0]).toMatchObject({type:'text'});
  expect(invalid.result?.structuredContent).toBeUndefined();
  expect(layout.safeParse(['kpi','iframe']).success).toBe(false);
  for(const args of [{widgets:['unsafe']},{orgId:b},{userId:'user-b'},{widgets:['html']}]){
    const body=await call('get_sales_overview',{...quarter,...args});
    expect(body.error||body.result?.isError).toBeTruthy();
    expect(body.result?.structuredContent).toBeUndefined();
    expect(JSON.stringify(body)).not.toContain('Amina');
  }
});
it('admin-only directory data and publication action never reach members, including widget calls',async()=>{
  expect(JSON.stringify(await ok('list_company_members',{}))).toContain('user-a');
  const admin=await call('approve_report',{runId:runA});
  expect(admin.result?.content?.[0].text).toContain('confirmationRequired');
  for(const [name,args] of [['list_company_members',{}],['approve_report',{runId:runA}],['bulk_import_orders',{csv:'private.csv'}]] as const){
    const denied=await call(name,args,a,'user-b');
    expect(denied.result?.content?.[0].text).toContain('403 Forbidden');
    expect(denied.result?.structuredContent).toBeUndefined();
    expect(JSON.stringify(denied)).not.toMatch(/user-a|confirmationToken|private.csv|members":/);
  }
});
