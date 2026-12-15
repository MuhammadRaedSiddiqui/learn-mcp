import { beforeAll, expect, it } from 'vitest';
import { env } from 'cloudflare:workers';
import { createScheduledController, createExecutionContext, waitOnExecutionContext, createMessageBatch, getQueueResult, runInDurableObject } from 'cloudflare:test';
import worker from '../src/index';
import { approvedRequest as request, setupAuthFor } from './fixtures';
import { signedInIdentity } from './oauth-identity';
import { resolveTenant } from '../src/tenant';
import { forTenant } from '../src/postgres';
import { companyEvents } from '../src/company-events';

let a: Awaited<ReturnType<typeof signedInIdentity>>, b: typeof a;
const jobs: { identity: typeof a; importId: string; requestId:string; id: number; foreignId: number }[] = [];
const requestIds=new Map<string,string>();
beforeAll(async () => {
  await setupAuthFor(['queue-path-shared','queue-path-enterprise']);
  await env.AUTH_DB.exec('DELETE FROM jwks;');
  await env.AUTH_DB.prepare("UPDATE tenants SET tier='enterprise',database_binding='HYPERDRIVE_ENTERPRISE' WHERE org_id='queue-path-enterprise'").run();
  a = await signedInIdentity('queue-a@example.test','queue-path-shared','198.51.100.71');
  b = await signedInIdentity('queue-b@example.test','queue-path-enterprise','198.51.100.72');
});

type ToolResult = { isError?: boolean; structuredContent?: Record<string, unknown>; content?: {text?:string}[] };
async function tool(identity: typeof a, name: string, args: object = {}): Promise<ToolResult> {
  const response = await request('tools/call', { name, arguments: args }, identity.bearer);
  expect(response.status).toBe(200);
  const result=(await response.json<{result:ToolResult}>()).result;
  if(name==='bulk_import_orders'&&typeof result.structuredContent?.importId==='string')requestIds.set(result.structuredContent.importId,response.headers.get('X-Request-Id')??'');
  return result;
}
async function context(identity: typeof a) {
  const ctx = await resolveTenant(env.AUTH_DB,identity.userId,identity.company);
  if (!ctx) throw new Error('Missing local queue fixture membership.');
  return ctx;
}
async function eventually(check: () => Promise<boolean>) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise(resolve => setTimeout(resolve, 75));
  }
  throw new Error('Local runtime queue did not complete within 15 seconds.');
}

it('runs MCP import through real queue delivery and the Worker consumer, with own and foreign assertions', async () => {
  for (const [identity, foreign, id, foreignId] of [[a,b,701,801],[b,a,801,701]] as const) {
    const configured = await tool(identity,'configure_sales_threshold',{thresholdMinor:1});
    const message = configured.content?.[0]?.text ?? '';
    expect(configured.isError, message.startsWith('{') ? 'Structured tool refusal (values omitted)' : message).not.toBe(true);
    const csv = `customer_id,ordered_on,product_id,quantity\n${id},2026-12-14,${id},2\n${id},2026-12-14,${id},3\n${id},2026-12-14,${foreignId},1`;
    const started = await tool(identity,'bulk_import_orders',{csv});
    expect(started.isError).not.toBe(true);
    const importId = String(started.structuredContent!.importId);
    const requestId=requestIds.get(importId)!;expect(requestId).toMatch(/^[a-f0-9-]{36}$/);
    jobs.push({identity,importId,requestId,id,foreignId});
    await eventually(async () => (await tool(identity,'get_import_status',{importId})).structuredContent?.finished === true);
    expect((await tool(identity,'get_import_status',{importId})).structuredContent).toMatchObject({rowsDone:2,rowsFailed:1,finished:true});
    expect((await tool(foreign,'get_import_status',{importId})).isError).toBe(true);
    const ctx = await context(identity);
    const rows = await forTenant(ctx, async(db,org) => (await db.query<{n:number}>(
      'SELECT count(*)::integer AS n FROM sales.orders o JOIN sales.import_rows r USING(org_id,order_id) WHERE o.org_id=$1 AND r.import_id=$2',[org,importId])).rows);
    expect(rows[0].n).toBe(2);
  }
});

it('runs scheduled outbox -> real event queue -> Worker consumer -> tenant Durable Object', async () => {
  expect(jobs).toHaveLength(2);
  for (const identity of [a,b]) {
    const tenant = await context(identity);
    const pending = await forTenant(tenant,async(db,org)=>(await db.query<{published:boolean;attempts:number}>(
      'SELECT published_at IS NOT NULL AS published,attempts FROM sales.event_outbox WHERE org_id=$1',[org])).rows);
    expect(pending).toHaveLength(3);
    expect(pending.every(event=>!event.published&&event.attempts===0)).toBe(true);
    expect(await runInDurableObject(companyEvents(identity.company),(_instance,state)=>state.storage.get('last-threshold:2026-12'))).toBeUndefined();
  }
  const ctx = createExecutionContext();
  await worker.scheduled(createScheduledController({cron:'* * * * *'}),env,ctx);
  await waitOnExecutionContext(ctx);
  for (const identity of [a,b]) {
    await eventually(async () => (await runInDurableObject(companyEvents(identity.company),(_instance,state)=>state.storage.get<string>('last-threshold:2026-12'))) !== undefined);
    const tenant = await context(identity);
    await eventually(async()=>forTenant(tenant,async(db,org)=>{
      const rows=(await db.query<{n:number}>('SELECT count(*)::integer AS n FROM sales.event_outbox WHERE org_id=$1 AND published_at IS NOT NULL AND attempts>=2',[org])).rows;
      return rows[0].n===3;
    }));
    const events = await forTenant(tenant,async(db,org)=>(await db.query<{name:string;attempts:number;published:boolean;request_id:string}>(
      'SELECT name,attempts,request_id,published_at IS NOT NULL AS published FROM sales.event_outbox WHERE org_id=$1',[org])).rows);
    expect(events.filter(e=>e.name==='order.created')).toHaveLength(2);
    expect(events.filter(e=>e.name==='sales.threshold_reached')).toHaveLength(1);
    expect(events.every(e=>e.published&&e.attempts>=2),'all event consumers completed delivery bookkeeping').toBe(true);
    expect(events.every(e=>e.request_id===jobs.find(job=>job.identity===identity)!.requestId),'outbox request IDs match the originating HTTP request').toBe(true);
    expect(await runInDurableObject(companyEvents(identity.company),(_instance,state)=>state.storage.get('org'))).toBe(identity.company);
    const recent = await tool(identity,'list_recent_events',{limit:20});
    expect(recent.isError).not.toBe(true);
    const visible = recent.structuredContent?.events as {data:{customerName?:string};_meta:{'learn-mcp/tenant':{orgId:string}}}[];
    expect(visible).toHaveLength(3);
    expect(visible.every(event=>event._meta['learn-mcp/tenant'].orgId===identity.company)).toBe(true);
    expect(JSON.stringify(recent)).toContain(identity===a?'Shared register':'Dedicated register');
    expect(JSON.stringify(recent)).not.toContain(identity===a?'Dedicated register':'Shared register');
  }
});

it('uses runtime queue batches to acknowledge malformed deliveries without writes', async () => {
  for (const queue of ['learn-mcp-step-17-order-imports','learn-mcp-step-17-order-imports-dlq','learn-mcp-step-17-events']) {
    const batch = createMessageBatch(queue,[{id:'invalid-envelope',timestamp:new Date(),attempts:1,body:{orgId:'forged'}}]);
    const ctx = createExecutionContext();
    await worker.queue(batch,env,ctx);
    const result = await getQueueResult(batch,ctx);
    expect(result.explicitAcks).toEqual(['invalid-envelope']);
    expect(result.retryMessages).toEqual([]);
  }
});
