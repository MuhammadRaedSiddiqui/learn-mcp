import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { env } from 'cloudflare:workers';
import { introspectWorkflow, introspectWorkflowInstance } from 'cloudflare:test';
import { setupAuthFor, approvedRequest as request, token } from './fixtures';
import { resolveTenant, tenantContext } from '../src/tenant';
import { forTenant } from '../src/postgres';
import { approveReport, publishReport, readReportPage, reportStatus, saveReport, startReport, withRun } from '../src/reports';
import { MAX_PARTIAL_BYTES, type ReportParams } from '../src/report-schema';

const org = 'report-integration', other = 'tenancy-enterprise';
async function asUser<T>(fn: () => Promise<T>, user = 'user-a', company = org) {
  const ctx = await resolveTenant(env.AUTH_DB,user,company);
  if (!ctx) throw new Error('Missing test identity.');
  return tenantContext.run(ctx,fn);
}
function params(): ReportParams { return { orgId: org,userId: 'user-a',requestId: crypto.randomUUID(),runId: crypto.randomUUID(),months: 12 }; }
async function draft(p = params()) {
  await asUser(async () => {
    const ctx = (await resolveTenant(env.AUTH_DB,'user-a',org))!;
    await forTenant(ctx, db => db.query("INSERT INTO sales.report_runs(org_id,run_id,user_id,year,status) VALUES ($1,$2,$3,2026,'running')", [org,p.runId,p.userId]),'write');
  });
  return p;
}
async function waiting(p: ReportParams) {
  await readReportPage(p,0,null,2_000_000_000);
  await saveReport(p);
  await withRun(p,'await-approval',db=>db.query("UPDATE sales.report_runs SET status='waiting' WHERE org_id=$1 AND run_id=$2",[org,p.runId]));
}
async function stored(p: ReportParams) {
  const ctx = (await resolveTenant(env.AUTH_DB,'user-a',org))!;
  return forTenant(ctx,async db => (await db.query(`SELECT r.status,p.published_at,p.published_by,p.summary,p.totals
    FROM sales.report_runs r LEFT JOIN sales.reports p USING(org_id,run_id) WHERE r.org_id=$1 AND r.run_id=$2`,[org,p.runId])).rows[0]);
}
beforeEach(async () => {
  await setupAuthFor([org,other]);
  await env.AUTH_DB.prepare("UPDATE tenants SET tier='enterprise',database_binding='HYPERDRIVE_ENTERPRISE' WHERE org_id=?").bind(other).run();
});
afterEach(()=>vi.restoreAllMocks());

it('returns identical not-found answers for missing and foreign runs before Workflow lookup', async () => {
  const p = await draft();
  const get = vi.spyOn(env.SALES_REPORT,'get');
  await expect(asUser(()=>reportStatus(p.runId),'user-a',other)).rejects.toThrow('Report not found.');
  await expect(asUser(()=>reportStatus(crypto.randomUUID()),'user-a',other)).rejects.toThrow('Report not found.');
  await expect(asUser(()=>approveReport(p.runId),'user-a',other)).rejects.toThrow('Report not found.');
  expect(get).not.toHaveBeenCalled();
});

it('rejects a non-admin and rejects approval unless waiting', async () => {
  const p = await draft();
  await expect(asUser(()=>approveReport(p.runId))).rejects.toThrow('not waiting');
  await waiting(p);
  await expect(asUser(()=>approveReport(p.runId),'user-b')).rejects.toThrow('Only a current company admin');
});

it('refuses publication after approving admin is demoted, without throwing or publishing', async () => {
  const p = await draft(); await waiting(p);
  const sendEvent = vi.fn().mockResolvedValue(undefined);
  vi.spyOn(env.SALES_REPORT,'get').mockResolvedValue({ sendEvent } as unknown as WorkflowInstance);
  await asUser(()=>approveReport(p.runId));
  expect(sendEvent).toHaveBeenCalledWith({ type:'report-approved',payload:{approverId:'user-a'} });
  // The real tool has accepted approval; demote BEFORE the real publish-step body.
  await env.AUTH_DB.prepare("UPDATE member SET role='member' WHERE organizationId=? AND userId='user-a'").bind(org).run();
  expect(await publishReport(p,'user-a')).toEqual({ published:false });
  const row = await stored(p);
  expect(row.status).toBe('refused'); expect(row.published_at).toBeNull();
});

it('refuses when the starter leaves, even with a different valid admin approving', async () => {
  const p = await draft(); await waiting(p);
  await env.AUTH_DB.prepare("UPDATE member SET role='admin' WHERE organizationId=? AND userId='user-b'").bind(org).run();
  vi.spyOn(env.SALES_REPORT,'get').mockResolvedValue({ sendEvent: vi.fn().mockResolvedValue(undefined) } as unknown as WorkflowInstance);
  await asUser(()=>approveReport(p.runId),'user-b');
  await env.AUTH_DB.prepare("DELETE FROM member WHERE organizationId=? AND userId='user-a'").bind(org).run();
  expect(await publishReport(p,'user-b')).toEqual({published:false});
  // Inspect under the remaining member.
  const ctx = (await resolveTenant(env.AUTH_DB,'user-b',org))!;
  const rows = await forTenant(ctx,async db=>(await db.query('SELECT published_at FROM sales.reports WHERE org_id=$1 AND run_id=$2',[org,p.runId])).rows);
  expect(rows[0].published_at).toBeNull();
});

it('saves one report row on repeated save and preserves first publication', async () => {
  const p = await draft(); await waiting(p); await saveReport(p);
  const ctx = (await resolveTenant(env.AUTH_DB,'user-a',org))!;
  const n = await forTenant(ctx,async db=>(await db.query('SELECT count(*)::integer AS n FROM sales.reports WHERE org_id=$1 AND run_id=$2',[org,p.runId])).rows[0].n);
  expect(n).toBe(1);
  await withRun(p,'approve',db=>db.query("UPDATE sales.report_runs SET approver_user_id='user-a' WHERE org_id=$1 AND run_id=$2",[org,p.runId]));
  expect(await publishReport(p,'user-a')).toEqual({published:true});
  const first = await stored(p);
  expect(await publishReport(p,'user-a')).toEqual({published:true});
  await saveReport(p);
  expect((await stored(p)).published_at).toEqual(first.published_at);
});

it('pages through split orders without losing lines, double-counting orders or exposing rows', async () => {
  const p = await draft();
  const ctx = (await resolveTenant(env.AUTH_DB,'user-a',org))!;
  await forTenant(ctx,async db=>{
    await db.query("INSERT INTO sales.orders VALUES ($1,77001,701,'2026-12-01') ON CONFLICT DO NOTHING",[org]);
    await db.query('INSERT INTO sales.order_items SELECT $1,77001,n,701,1,0.10 FROM generate_series(1,205) n ON CONFLICT DO NOTHING',[org]);
  },'write');
  const a = await readReportPage(p,0,{orderId:77000,line:0},77001);
  expect(a.orders).toBe(1); expect(a.revenue).toBe('10.00'); expect(a.more).toBe(true);
  expect(new TextEncoder().encode(JSON.stringify(a)).length).toBeLessThan(MAX_PARTIAL_BYTES);
  expect(a).not.toHaveProperty('rows');
  expect(await readReportPage(p,0,{orderId:77000,line:0},77001)).toEqual(a);
  const b = await readReportPage(p,1,a.cursor,77001);
  const c = await readReportPage(p,2,b.cursor,77001);
  expect(b.orders).toBe(0); expect(c.orders).toBe(0); expect(c.more).toBe(false);
  await saveReport(p);
  expect((await stored(p)).summary).toEqual({year:2026,orders:1,revenue:'20.50',products:1,customers:1});
});

it('runs the real Workflow from start through waiting, approval and done with a small status', async () => {
  await using all = await introspectWorkflow(env.SALES_REPORT);
  await all.modifyAll(async m=>{await m.disableRetryDelays();});
  const {runId} = await asUser(()=>startReport(2026));
  const [instance] = await all.get();
  await instance.waitForStepResult({name:'await-approval'});
  const waitingStatus = await asUser(()=>reportStatus(runId));
  expect(waitingStatus.status).toBe('waiting');
  await asUser(()=>approveReport(runId));
  await instance.waitForStatus('complete');
  const result = await asUser(()=>reportStatus(runId));
  expect(result.status).toBe('done'); expect(result.summary?.year).toBe(2026);
  expect(JSON.stringify(result).length).toBeLessThan(1024);
  expect(Object.keys(result).sort()).toEqual(['currentStep','status','summary']);
});

it('expires an approval wait with a clear reason', async () => {
  await using all = await introspectWorkflow(env.SALES_REPORT);
  await all.modifyAll(async m=>{await m.forceEventTimeout({name:'approval-event'});});
  const {runId} = await asUser(()=>startReport(2026));
  const [instance] = await all.get(); await instance.waitForStatus('complete');
  expect(await asUser(()=>reportStatus(runId))).toMatchObject({status:'expired',failedStep:'approval-event',reason:expect.stringContaining('24 hours')});
});

it('retries a real step after one injected failure and completes', async () => {
  await using all = await introspectWorkflow(env.SALES_REPORT);
  await all.modifyAll(async m=>{
    await m.disableRetryDelays();
    await m.mockStepError({name:'save-report'},new Error('Transient test database timeout'),1);
  });
  const {runId} = await asUser(()=>startReport(2026));
  const [instance] = await all.get(); await instance.waitForStepResult({name:'await-approval'});
  await asUser(()=>approveReport(runId)); await instance.waitForStatus('complete');
  expect((await asUser(()=>reportStatus(runId))).status).toBe('done');
});

it('records exhausted step failures without leaking stacks or raw error messages', async () => {
  await using all = await introspectWorkflow(env.SALES_REPORT);
  await all.modifyAll(async m=>{await m.disableRetryDelays(); await m.mockStepError({name:'save-report'},new Error('PRIVATE_DRIVER_DETAIL'));});
  const {runId} = await asUser(()=>startReport(2026));
  const [instance] = await all.get(); await instance.waitForStatus('complete');
  const result = await asUser(()=>reportStatus(runId));
  expect(result).toMatchObject({status:'failed',failedStep:'save-report',nextAction:expect.stringContaining('new report')});
  expect(JSON.stringify(result)).not.toContain('PRIVATE_DRIVER_DETAIL');
});

it('advertises strict identity-free schemas and appropriate tool annotations', async () => {
  const res = await request('tools/list',{},await token('user-a',org));
  const rpc = await res.json<{result:{tools:{name:string;inputSchema:{properties:object;additionalProperties:boolean};annotations:Record<string,boolean>}[]}}>();
  const tools = rpc.result.tools.filter(t=>['start_sales_report','get_report_status','approve_report'].includes(t.name));
  expect(tools).toHaveLength(3);
  for (const tool of tools) {
    expect(tool.inputSchema.additionalProperties).toBe(false);
    expect(tool.inputSchema.properties).not.toHaveProperty('orgId');
    expect(tool.annotations.readOnlyHint).toBe(tool.name==='get_report_status');
  }
});
