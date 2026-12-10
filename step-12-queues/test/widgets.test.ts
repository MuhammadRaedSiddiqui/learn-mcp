import { beforeEach, expect, it } from 'vitest';
import { env } from 'cloudflare:workers';
import { request, setupAuthFor, token } from './fixtures';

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
  for (const [org,own,foreign,label] of [[a,701,801,'Shared register'],[b,801,701,'Dedicated register']] as const) {
    const orders = await call('list_orders',{to:'2026-09-01'},org);
    expect(orders.rpc.result?.structuredContent?.orders).toEqual([expect.objectContaining({customer:label})]);
    const chart = await call('get_sales_summary',{groupBy:'customer',to:'2026-09-01'},org);
    expect(chart.rpc.result?.structuredContent?.rows).toEqual([expect.objectContaining({label})]);
    const form = await call('open_order_form',{},org);
    expect(form.rpc.result?.structuredContent?.customers).toEqual([{id:own,name:label}]);
    expect(form.rpc.result?.structuredContent?.products).toEqual([{id:own,name:label}]);
    for (const [name,args] of [
      ['list_orders',{orgId:org===a?b:a}], ['get_sales_summary',{companyId:org===a?b:a}],
      ['open_order_form',{org_id:org===a?b:a}],
      ['create_order',{customerId:foreign,orderedOn:'2026-12-09',items:[{productId:own,quantity:1}]}],
      ['create_order',{customerId:own,orderedOn:'2026-12-09',items:[{productId:foreign,quantity:1}]}],
      ['create_order',{orgId:org===a?b:a,customerId:own,orderedOn:'2026-12-09',items:[{productId:own,quantity:1}]}],
    ] as [string,Record<string,unknown>][]) {
      const {rpc} = await call(name,args,org);
      expect(Boolean(rpc.error || rpc.result?.isError)).toBe(true);
      if (rpc.result?.isError && name === 'create_order' && !('orgId' in args)) {
        expect(rpc.result.structuredContent).toEqual({error:expect.any(String)});
      }
    }
    expect(orders.rpc.result?.content?.[0].text).toContain('orders');
    expect(chart.rpc.result?.content?.[0].text).toContain('Revenue');
  }
  expect((await call('list_orders',{limit:25},b)).rpc.result?.structuredContent).toEqual(before);
});
it('rechecks membership for all widget callbacks after a token has been issued', async () => {
  const bearer = await token('user-a',a);
  await env.AUTH_DB.prepare('DELETE FROM member WHERE organizationId=? AND userId=?').bind(a,'user-a').run();
  for (const name of ['list_orders','get_sales_summary','open_order_form','create_order']) {
    const response = await request('tools/call',{name,arguments:{}},bearer);
    expect(response.status).toBe(403);
  }
});
