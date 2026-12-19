import { beforeEach, expect, it } from 'vitest';
import { env } from 'cloudflare:workers';
import { approvedRequest as request, setupAuthFor, token } from './fixtures';
import { resolveTenant } from '../src/tenant';
import { forTenant } from '../src/postgres';

const a = 'tenancy-shared';
const b = 'tenancy-enterprise';
beforeEach(async () => {
  await setupAuthFor([a,b]);
  await env.AUTH_DB.prepare("UPDATE tenants SET tier='enterprise', database_binding='HYPERDRIVE_ENTERPRISE' WHERE org_id=?").bind(b).run();
});
type Rpc = { error?: unknown; result?: { isError?: boolean; structuredContent?: Record<string, unknown>; content?: {text:string}[] } };
async function call(name:string, args:Record<string,unknown>, org=a, bearer?:string) {
  const response = await request('tools/call',{name,arguments:args},bearer ?? await token('user-a',org));
  return {status:response.status, rpc:await response.json<Rpc>()};
}
async function rowCounts(org:string) {
  const ctx=await resolveTenant(env.AUTH_DB,'user-a',org);
  if(!ctx)throw new Error('Missing fixture company membership.');
  return forTenant(ctx,async(db,company)=>(await db.query<{orders:number;items:number}>(`
    SELECT (SELECT count(*)::integer FROM sales.orders WHERE org_id=$1) AS orders,
      (SELECT count(*)::integer FROM sales.order_items WHERE org_id=$1) AS items
  `,[company])).rows[0]);
}
const allCounts=()=>Promise.all([rowCounts(a),rowCounts(b)]);
function noForeignData(rpc:Rpc,org:string) {
  const serialized=JSON.stringify(rpc);
  expect(serialized).not.toContain(org===a?'Dedicated register':'Shared register');
  expect(serialized).not.toContain('foreign sentinel');
}
it('links table, chart and form resources and serves self-contained standard Apps HTML', async () => {
  const bearer = await token('user-a',a);
  const listed = await (await request('tools/list',{},bearer)).json<{result:{tools:{name:string;_meta?:{ui?:{resourceUri?:string}}}[]}}>();
  for (const [name,uri] of [['list_orders','ui://stockroom/orders-table.html'],['get_sales_summary','ui://stockroom/sales-chart.html'],['open_order_form','ui://stockroom/order-form.html'],['create_order','ui://stockroom/order-form.html']]) {
    expect(listed.result.tools.find(t=>t.name===name)?._meta?.ui?.resourceUri).toBe(uri);
    const resource = await (await request('resources/read',{uri},bearer)).json<{result:{contents:{text:string;mimeType:string;_meta:{ui:{csp:unknown}}}[]}}>();
    const content = resource.result.contents[0];
    expect(content.mimeType).toBe('text/html;profile=mcp-app');
    expect(content.text).toContain('<script>');
    expect(content.text).not.toMatch(/<script[^>]+src=|<link[^>]+href=|window\.openai/);
    expect(content._meta.ui.csp).toEqual({connectDomains:[],resourceDomains:[]});
  }
});
it('company A cannot read or create company B data through any widget tool', async () => {
  const before = (await call('list_orders',{limit:25},b)).rpc.result?.structuredContent;
  const beforeCounts=await allCounts();
  expect(beforeCounts.every(count=>count.orders>0 && count.items>0)).toBe(true);
  for (const [org,own,foreign,label] of [[a,701,801,'Shared register'],[b,801,701,'Dedicated register']] as const) {
    const orders = await call('list_orders',{to:'2026-09-01'},org);
    expect(orders.rpc.result?.structuredContent?.orders).toEqual([expect.objectContaining({customer:label})]);
    const chart = await call('get_sales_summary',{groupBy:'customer',to:'2026-09-01'},org);
    expect(chart.rpc.result?.structuredContent?.rows).toEqual([expect.objectContaining({label})]);
    const form = await call('open_order_form',{},org);
    expect(form.rpc.result?.structuredContent?.customers).toEqual([{id:own,name:label}]);
    expect(form.rpc.result?.structuredContent?.products).toEqual([{id:own,name:label}]);
    for(const rpc of [orders.rpc,chart.rpc,form.rpc])noForeignData(rpc,org);
    for (const [name,args] of [
      ['list_orders',{orgId:org===a?b:a}], ['get_sales_summary',{companyId:org===a?b:a}],
      ['open_order_form',{org_id:org===a?b:a}],
      ['create_order',{customerId:foreign,orderedOn:'2026-12-09',items:[{productId:own,quantity:1}]}],
      ['create_order',{customerId:own,orderedOn:'2026-12-09',items:[{productId:foreign,quantity:1}]}],
      ['create_order',{orgId:org===a?b:a,customerId:own,orderedOn:'2026-12-09',items:[{productId:own,quantity:1}]}],
    ] as [string,Record<string,unknown>][]) {
      const countsBefore=await allCounts();
      const response=await call(name,args,org);
      const {rpc}=response;
      expect(Boolean(rpc.error || rpc.result?.isError)).toBe(true);
      noForeignData(rpc,org);
      expect(await allCounts()).toEqual(countsBefore);
      if (name === 'create_order' && !('orgId' in args)) {
        expect(response.status).toBe(200);
        expect(rpc.error).toBeUndefined();
        expect(rpc.result?.isError).toBe(true);
        const result=rpc.result!;
        // Preserve the refusal assertion using the schema-compatible error shape.
        expect(result.structuredContent).toBeUndefined();
        expect(result).not.toHaveProperty('structuredContent');
        const customer=args.customerId===foreign;
        const message=customer?'Customer not found. Use a customer ID from your company.':
          'Product not found. Check all product IDs and try again.';
        expect(result.content).toEqual([{type:'text',text:message}]);
        const missing=await call('create_order',{
          customerId:customer?2_147_483_647:own,orderedOn:'2026-12-09',
          items:[{productId:customer?own:2_147_483_647,quantity:1}],
        },org);
        // Full HTTP status/RPC equality includes every SDK envelope field.
        expect(missing).toEqual(response);
        noForeignData(missing.rpc,org);
        expect(await allCounts()).toEqual(countsBefore);
      }
    }
    expect(orders.rpc.result?.content?.[0].text).toContain('orders');
    expect(chart.rpc.result?.content?.[0].text).toContain('Revenue');
  }
  expect((await call('list_orders',{limit:25},b)).rpc.result?.structuredContent).toEqual(before);
  expect(await allCounts()).toEqual(beforeCounts);
});
it('rechecks membership for all widget callbacks after a token has been issued', async () => {
  const bearer = await token('user-a',a);
  await env.AUTH_DB.prepare('DELETE FROM member WHERE organizationId=? AND userId=?').bind(a,'user-a').run();
  for (const name of ['list_orders','get_sales_summary','open_order_form','create_order']) {
    const response = await request('tools/call',{name,arguments:{}},bearer);
    expect(response.status).toBe(403);
  }
});
