import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { env, exports } from 'cloudflare:workers';
import { introspectWorkflow } from 'cloudflare:test';
import { setupAuthFor, approvedRequest as request, token } from './fixtures';
import { request as unconfirmedRequest } from './fixtures';
import { resolveTenant, tenant, tenantContext } from '../src/tenant';
import { startTaskReport } from '../src/reports';
import * as reports from '../src/reports';
import { forTenant } from '../src/postgres';
import * as postgres from '../src/postgres';
import { ReportCancelled, reportToolResult, type ReportParams } from '../src/report-schema';
import { TASK_EXTENSION } from '../src/tasks';

const org = 'task-tenant-a', other = 'task-tenant-b';
async function asUser<T>(fn: () => Promise<T>, user = 'user-a', company = org) {
  const ctx = await resolveTenant(env.AUTH_DB, user, company);
  if (!ctx) throw new Error('Missing test identity.');
  return tenantContext.run(ctx, fn);
}
async function taskCall(method: string, params: Record<string, unknown>, user = 'user-a', company = org, tasks = true) {
  const response = await request(method, params, await token(user, company), tasks ? { extensions: { [TASK_EXTENSION]: {} } } : {});
  const text = await response.text();
  let rpc: unknown;
  try { rpc = JSON.parse(text); } catch { rpc = { raw: text }; }
  return { status: response.status, rpc: rpc as { result?: any; error?: any } };
}
async function toolCall(name: string, args: Record<string, unknown>, user = 'user-a', company = org) {
  const { rpc } = await taskCall('tools/call', { name, arguments: args }, user, company, false);
  if (rpc.error) throw new Error(`tool ${name} failed: ${JSON.stringify(rpc.error)}`);
  if (rpc.result?.isError) throw new Error(`tool ${name} isError: ${JSON.stringify(rpc.result)}`);
  return rpc.result?.structuredContent;
}
async function wfStatus(runId: string): Promise<string> {
  try {
    const runtime = await (await env.SALES_REPORT.get(runId)).status() as { status?: unknown };
    return typeof runtime.status === 'string' ? runtime.status : 'unknown';
  } catch { return 'unknown'; }
}
async function waitFor(check: () => Promise<boolean>, label: string, timeoutMs = 20000) {
  const start = Date.now();
  for (;;) {
    if (await check()) return;
    if (Date.now() - start > timeoutMs) throw new Error(`Timed out waiting for ${label}.`);
    await new Promise(resolve => setTimeout(resolve, 150));
  }
}
async function startTaskViaTool(year = 2026, months = 12, user = 'user-a', company = org): Promise<string> {
  const { rpc } = await taskCall('tools/call', { name: 'generate_sales_report', arguments: { year, months } }, user, company);
  const out = rpc.result;
  expect(out.resultType).toBe('task');
  expect(out.structuredContent).toBeUndefined();
  expect(out.createdAt).toMatch(/^\d{4}-/); expect(out.ttlMs).toBeNull();
  expect(out.status).toBe('working');
  expect(out.pollIntervalMs).toBe(2000);
  return out.taskId as string;
}
async function taskStatusOf(taskId: string, user = 'user-a', company = org) {
  const { rpc } = await taskCall('tasks/get', { taskId }, user, company);
  if (rpc.error) throw new Error(`tasks/get failed: ${JSON.stringify(rpc.error)}`);
  return rpc.result;
}
async function storedRun(taskId: string) {
  return asUser(() => forTenant(tenant(), async (db, company) => {
    const { rows: [row] } = await db.query('SELECT status,current_step,reason,finished_at FROM sales.report_runs WHERE org_id=$1 AND run_id=$2', [company, taskId]);
    return row;
  }));
}
beforeEach(async () => {
  await setupAuthFor([org, other]);
  await env.AUTH_DB.prepare("UPDATE tenants SET tier='enterprise',database_binding='HYPERDRIVE_ENTERPRISE' WHERE org_id=?").bind(other).run();
});
afterEach(() => vi.restoreAllMocks());

it('requires sealed typed approval for task cancellation before touching the Workflow',async()=>{
  const taskId=crypto.randomUUID();
  await asUser(()=>forTenant(tenant(),db=>db.query("INSERT INTO sales.report_runs(org_id,run_id,user_id,year,months,status) VALUES ($1,$2,'user-a',2026,12,'running')",[org,taskId]),'write'));
  const terminate=vi.fn().mockResolvedValue(undefined),status=vi.fn().mockResolvedValue({status:'running'});
  const get=vi.spyOn(env.SALES_REPORT,'get').mockResolvedValue({status,terminate} as unknown as Awaited<ReturnType<typeof env.SALES_REPORT.get>>);
  const caps={extensions:{[TASK_EXTENSION]:{}},elicitation:{form:{}}},bearer=await token('user-a',org);
  const first=await unconfirmedRequest('tasks/cancel',{taskId},bearer,caps);
  const initial=await first.json<{result:{resultType:string;requestState:string}}>();
  expect(initial.result.resultType).toBe('input_required');expect(get).not.toHaveBeenCalled();
  const refused=await unconfirmedRequest('tasks/cancel',{taskId,requestState:initial.result.requestState,inputResponses:{confirm:{action:'accept',content:{confirmation:'WRONG'}}}},bearer,caps);
  expect(await refused.json()).toMatchObject({result:{isError:true}});expect(terminate).not.toHaveBeenCalled();
  expect((await storedRun(taskId)).status).toBe('running');
  const confirmed=await unconfirmedRequest('tasks/cancel',{taskId,requestState:initial.result.requestState,inputResponses:{confirm:{action:'accept',content:{confirmation:'CANCEL'}}}},bearer,caps);
  expect(await confirmed.json()).toMatchObject({result:{resultType:'complete'}});
  expect(terminate).toHaveBeenCalledTimes(1);expect((await storedRun(taskId)).status).toBe('cancelled');
});

it.each(['done', 'publishing', 'cancelled', 'failed', 'refused', 'expired', 'missing'] as const)(
  'refreshes a publishing row exactly once after Workflow completion: fresh %s', async freshStatus => {
    const runId = crypto.randomUUID(), ctx = (await resolveTenant(env.AUTH_DB, 'user-a', org))!;
    const initialTime = '2026-12-12T13:07:27.000Z', freshTime = '2026-12-12T13:07:31.000Z';
    const summary = { year: 2026, orders: 1, revenue: '42.00', products: 1, customers: 1 };
    const realForTenant = forTenant;
    await realForTenant(ctx, async db => {
      await db.query(`INSERT INTO sales.report_runs
        (org_id,run_id,user_id,year,months,status,current_step,updated_at)
        VALUES ($1,$2,'user-a',2026,18,'publishing','publish',$3)`, [org, runId, initialTime]);
      await db.query(`INSERT INTO sales.reports(org_id,run_id,user_id,year,totals,summary)
        VALUES ($1,$2,'user-a',2026,'{}',$3)`, [org, runId, JSON.stringify(summary)]);
    }, 'write');
    const reads = vi.spyOn(postgres, 'forTenant');
    const status = vi.fn(async () => {
      expect(reads).toHaveBeenCalledTimes(1);
      if (freshStatus === 'missing') {
        // Simulate disappearance at the next company-scoped lookup, without
        // granting the test connector DELETE rights or changing the schema.
        reads.mockResolvedValueOnce(null);
      } else if (freshStatus !== 'publishing') {
        await realForTenant(ctx, db => db.query(`UPDATE sales.report_runs
          SET status=$3,reason='Terminal test reason.',updated_at=$4 WHERE org_id=$1 AND run_id=$2`,
        [org, runId, freshStatus, freshTime]), 'write');
      }
      return { status: 'complete' };
    });
    vi.spyOn(env.SALES_REPORT, 'get').mockResolvedValue({ status } as unknown as WorkflowInstance);
    const { rpc } = await taskCall('tasks/get', { taskId: runId });
    expect(reads).toHaveBeenCalledTimes(2);
    expect(reads.mock.calls.every(([context, , mode]) => context.orgId === org && mode === undefined)).toBe(true);
    expect(status).toHaveBeenCalledTimes(1);
    if (freshStatus === 'missing') {
      expect(rpc.error).toEqual({ code: -32602, message: 'Task not found.' });
      expect(rpc.result).toBeUndefined();
      return;
    }
    expect(rpc.error).toBeUndefined();
    expect(rpc.result.lastUpdatedAt).toBe(freshStatus === 'publishing' ? initialTime : freshTime);
    if (freshStatus === 'publishing') {
      expect(rpc.result.status).toBe('failed');
      expect(rpc.result.error).toEqual({ code: -32603, message: 'Report completion could not be verified.' });
    } else if (freshStatus === 'cancelled') {
      expect(rpc.result.status).toBe('cancelled');
      expect(rpc.result.statusMessage).toBe('Terminal test reason.');
      expect(rpc.result.error).toBeUndefined();
    } else {
      expect(rpc.result.status).toBe('completed');
      expect(rpc.result.error).toBeUndefined();
      if (freshStatus === 'done') {
        expect(rpc.result.result.structuredContent).toEqual({ taskId: runId, status: 'completed', year: 2026, months: 18, summary });
        expect(rpc.result.result.isError).not.toBe(true);
      } else {
        expect(rpc.result.result.isError).toBe(true);
        expect(rpc.result.result.content[0].text).toBe('Terminal test reason.');
      }
    }
  },
);

it('advertises Tasks alongside existing extensions without changing non-Tasks tool discovery', async () => {
  const plain = await taskCall('server/discover', {}, 'user-a', org, false);
  expect(plain.rpc.result.capabilities.extensions).toHaveProperty(TASK_EXTENSION);
  expect(plain.rpc.result.capabilities.extensions).toHaveProperty('io.modelcontextprotocol/skills');
  const a = await taskCall('tools/list', {}, 'user-a', org, false);
  const b = await taskCall('tools/list', {});
  expect(a.rpc.result.tools).toEqual(b.rpc.result.tools);
  expect(a.rpc.result.tools.map((t: { name: string }) => t.name)).toEqual(expect.arrayContaining([
    'generate_sales_report', 'start_sales_report', 'get_report_status', 'approve_report',
  ]));
});

it('negotiates per request: task creation is durable, while non-Tasks calls return normal receipts', async () => {
  const taskId = await startTaskViaTool();
  expect((await taskStatusOf(taskId)).taskId).toBe(taskId);
  const plain = await taskCall('tools/call', { name: 'generate_sales_report', arguments: { year: 2026 } }, 'user-a', org, false);
  expect(plain.rpc.result.resultType).toBe('complete');
  expect(plain.rpc.result.structuredContent.status).toBe('working');
  expect(plain.rpc.result.structuredContent.taskId).not.toBe(taskId);
  expect(plain.rpc.result.content[0].text).toContain('get_report_status');
  const create = vi.spyOn(env.SALES_REPORT, 'create');
  const large = await taskCall('tools/call', { name: 'generate_sales_report', arguments: { year: 2026, months: 18 } }, 'user-a', org, false);
  expect(large.rpc.result.isError).toBe(true);
  expect(large.rpc.result.content[0].text).toContain('Tasks support');
  const invalid = await taskCall('tools/call', { name: 'generate_sales_report', arguments: { year: '2026' } });
  expect(invalid.rpc.error.code).toBe(-32602);
  expect(create).not.toHaveBeenCalled();
});

it.each(['tasks/get', 'tasks/update', 'tasks/cancel'])('requires the capability on each %s request before accessing a task', async method => {
  const get = vi.spyOn(env.SALES_REPORT, 'get');
  const out = await taskCall(method, { taskId: crypto.randomUUID(), inputResponses: {} }, 'user-a', org, false);
  expect(out.rpc.error).toEqual({ code: -32021, message: 'Tasks capability is required.',
    data: { requiredCapabilities: { extensions: { [TASK_EXTENSION]: {} } } } });
  expect(get).not.toHaveBeenCalled();
});

it.each(['jsonrpc', 'version', 'routing', 'name', 'accept'])('rejects invalid %s before Workflow access', async fault => {
  const taskId = crypto.randomUUID(), get = vi.spyOn(env.SALES_REPORT, 'get');
  const meta = { 'io.modelcontextprotocol/protocolVersion': fault === 'version' ? '2025-11-25' : '2026-07-28',
    'io.modelcontextprotocol/clientCapabilities': { extensions: { [TASK_EXTENSION]: {} } } };
  const response = await exports.default.fetch(new Request('http://localhost:8787/mcp', { method: 'POST', headers: {
    'Content-Type': 'application/json', Accept: fault === 'accept' ? 'text/plain' : 'application/json, text/event-stream',
    'MCP-Protocol-Version': '2026-07-28', 'Mcp-Method': fault === 'routing' ? 'tasks/cancel' : 'tasks/get',
    'Mcp-Name': fault === 'name' ? crypto.randomUUID() : taskId, Authorization: `Bearer ${await token('user-a', org)}`,
  }, body: JSON.stringify({ jsonrpc: fault === 'jsonrpc' ? '1.0' : '2.0', id: 8, method: 'tasks/get', params: { taskId, _meta: meta } }) }));
  const out = await response.json<{ error: { code: number } }>();
  expect(out.error.code).toBe(['jsonrpc', 'version'].includes(fault) ? -32600 : -32020);
  expect(get).not.toHaveBeenCalled();
});

it('ignores unknown input keys only after company authorization and preserves the outstanding confirmation', async () => {
  const taskId = await startTaskViaTool(2026, 18);
  await waitFor(async () => (await taskStatusOf(taskId)).status === 'input_required', 'size gate');
  const get = vi.spyOn(env.SALES_REPORT, 'get');
  expect((await taskCall('tasks/update', { taskId, inputResponses: { unknown: null } })).rpc.result).toEqual({ resultType: 'complete' });
  expect(get).not.toHaveBeenCalled();
  expect((await taskStatusOf(taskId)).status).toBe('input_required');
});

it('returns a completed tool error for a durable business failure, even while the Workflow is parked', async () => {
  const taskId = await startTaskViaTool(2026, 18);
  await waitFor(async () => (await taskStatusOf(taskId)).status === 'input_required', 'size gate');
  await asUser(() => forTenant(tenant(), db => db.query("UPDATE sales.report_runs SET status='expired',reason='Confirmation expired.' WHERE org_id=$1 AND run_id=$2", [org, taskId]), 'write'));
  const out = await taskStatusOf(taskId);
  expect(out.status).toBe('completed'); expect(out.error).toBeUndefined();
  expect(out.result.isError).toBe(true); expect(reportToolResult.safeParse(out.result).success).toBe(true);
});

it('refuses foreign task IDs exactly like unknown IDs, before touching the Workflow binding', async () => {
  const { runId } = await asUser(() => startTaskReport(2026, 12));
  const get = vi.spyOn(env.SALES_REPORT, 'get');
  const unknownId = crypto.randomUUID();
  for (const [method, extra] of [['tasks/get', {}], ['tasks/cancel', {}],
    ['tasks/update', { inputResponses: {} }], ['tasks/update', { inputResponses: { unknown: null } }],
    ['tasks/update', { inputResponses: { 'size-confirm': { action: 'accept', content: { confirm: true } } } }]] as const) {
    const foreign = await taskCall(method, { taskId: runId, ...extra }, 'user-a', other);
    const missing = await taskCall(method, { taskId: unknownId, ...extra }, 'user-a', other);
    expect(foreign.rpc).toEqual(missing.rpc);
    expect(foreign.rpc.error).toEqual({ code: -32602, message: 'Task not found.' });
  }
  expect(get).not.toHaveBeenCalled();
});

it('cancelling a task terminates its Workflow run and reports cancelled', async () => {
  const taskId = await startTaskViaTool(2026, 12);
  await waitFor(async () => ['running', 'waiting', 'paused', 'waitingForPause'].includes(await wfStatus(taskId)), 'workflow to start');
  const instance = await env.SALES_REPORT.get(taskId);
  const terminate = vi.fn(() => instance.terminate());
  const get = vi.spyOn(env.SALES_REPORT, 'get').mockResolvedValue({
    status: () => instance.status(), terminate,
  } as unknown as WorkflowInstance);
  const cancelled = await taskCall('tasks/cancel', { taskId });
  expect(get).toHaveBeenCalledWith(taskId);
  expect(terminate).toHaveBeenCalledTimes(1);
  expect(cancelled.rpc.result).toEqual({ resultType: 'complete' });
  await waitFor(async () => (await wfStatus(taskId)) === 'terminated', 'workflow to terminate');
  const view = await taskStatusOf(taskId);
  expect(view.status).toBe('cancelled');
  expect(view.resultType).toBe('complete');
  expect(String(view.statusMessage)).toMatch(/cancel/i);
});

it('failed termination preserves the run, hides internals and allows cancellation to be retried', async () => {
  const taskId = await startTaskViaTool(2026, 18);
  await waitFor(async () => (await taskStatusOf(taskId)).status === 'input_required', 'size confirmation gate');
  const before = await storedRun(taskId);
  const instance = await env.SALES_REPORT.get(taskId);
  const terminate = vi.fn<() => Promise<void>>().mockRejectedValueOnce(new Error('PRIVATE_TERMINATION_DETAIL'))
    .mockImplementation(() => instance.terminate());
  vi.spyOn(env.SALES_REPORT, 'get').mockResolvedValue({
    status: () => instance.status(), terminate,
  } as unknown as WorkflowInstance);

  const failed = await taskCall('tasks/cancel', { taskId });
  expect(failed.rpc.error).toEqual({ code: -32603,
    message: 'Cancellation could not be confirmed. Check the task and retry the request.' });
  expect(JSON.stringify(failed.rpc)).not.toContain('PRIVATE_TERMINATION_DETAIL');
  expect(await storedRun(taskId)).toEqual(before);
  expect(await wfStatus(taskId)).not.toBe('terminated');

  expect((await taskCall('tasks/cancel', { taskId })).rpc.result).toEqual({ resultType: 'complete' });
  expect(terminate).toHaveBeenCalledTimes(2);
  expect((await storedRun(taskId)).status).toBe('cancelled');
  await waitFor(async () => (await wfStatus(taskId)) === 'terminated', 'workflow to terminate after retry');
});

it('starter-removal cancellation also leaves the run unchanged when termination fails', async () => {
  const taskId = await startTaskViaTool(2026, 18);
  await waitFor(async () => (await taskStatusOf(taskId)).status === 'input_required', 'size confirmation gate');
  const before = await storedRun(taskId);
  const terminate = vi.fn().mockRejectedValue(new Error('PRIVATE_TERMINATION_DETAIL'));
  vi.spyOn(env.SALES_REPORT, 'get').mockResolvedValue({ terminate } as unknown as WorkflowInstance);
  await env.AUTH_DB.prepare('DELETE FROM member WHERE organizationId=? AND userId=?').bind(org, 'user-a').run();
  const failed = await taskCall('tasks/get', { taskId }, 'user-b', org);
  expect(failed.rpc.error).toMatchObject({ code: -32603, message: expect.stringContaining('retry') });
  expect(JSON.stringify(failed.rpc)).not.toContain('PRIVATE_TERMINATION_DETAIL');
  expect(terminate).toHaveBeenCalledTimes(1);
  const stored = await asUser(() => forTenant(tenant(), async (db, company) =>
    (await db.query('SELECT status,current_step,reason,finished_at FROM sales.report_runs WHERE org_id=$1 AND run_id=$2', [company, taskId])).rows[0]), 'user-b');
  expect(stored).toEqual(before);
});

it('cancelled runs block actions and stop the real Workflow without retrying the cancelled step', async () => {
  const p: ReportParams = { orgId: org, userId: 'user-a', requestId: crypto.randomUUID(), runId: crypto.randomUUID(), months: 12 };
  await asUser(() => forTenant(tenant(), db => db.query(`INSERT INTO sales.report_runs
    (org_id,run_id,user_id,year,status,reason,finished_at) VALUES ($1,$2,$3,2026,'cancelled','Cancelled by user',now())`,
  [org, p.runId, p.userId]), 'write'));
  const before = await storedRun(p.runId);
  const action = vi.fn().mockResolvedValue({ worked: true });
  // The guard applies even to bookkeeping that bypasses membership checks.
  await expect(reports.withRun(p, 'must-not-run', action, false)).rejects.toBeInstanceOf(ReportCancelled);
  expect(action).not.toHaveBeenCalled();

  await using all = await introspectWorkflow(env.SALES_REPORT);
  await all.modifyAll(async m => { await m.disableRetryDelays(); });
  const guarded = vi.spyOn(reports, 'withRun');
  await env.SALES_REPORT.create({ id: p.runId, params: p });
  const [instance] = await all.get();
  await instance.waitForStatus('complete');
  expect(await instance.getOutput()).toEqual({ status: 'cancelled' });
  // Retry delays are disabled, not retries: a retryable guard would run four times.
  expect(guarded).toHaveBeenCalledTimes(1);
  expect(guarded.mock.calls[0][1]).toBe('initialize');
  expect(await storedRun(p.runId)).toEqual(before);
  await asUser(() => forTenant(tenant(), async (db, company) => {
    const { rows: [counts] } = await db.query(`SELECT
      (SELECT count(*)::int FROM sales.report_pages WHERE org_id=$1 AND run_id=$2) AS pages,
      (SELECT count(*)::int FROM sales.reports WHERE org_id=$1 AND run_id=$2) AS reports`, [company, p.runId]);
    expect(counts).toEqual({ pages: 0, reports: 0 });
  }));
});

it('removing the starter during input_required cancels the task with a clear reason', async () => {
  const taskId = await startTaskViaTool(2026, 18);
  await waitFor(async () => (await taskStatusOf(taskId)).status === 'input_required', 'size confirmation gate');
  await env.AUTH_DB.prepare('DELETE FROM member WHERE organizationId=? AND userId=?').bind(org, 'user-a').run();
  // The removed user cannot answer anymore: membership is re-checked per request.
  const denied = await taskCall('tasks/update', { taskId, inputResponses: { 'size-confirm': { action: 'accept', content: { confirm: true } } } }, 'user-a', org);
  expect(denied.status).toBe(403);
  // The next poll by a remaining member cancels instead of hanging.
  const after = await taskCall('tasks/get', { taskId }, 'user-b', org);
  expect(after.rpc.result.status).toBe('cancelled');
  expect(String(after.rpc.result.statusMessage)).toMatch(/no longer a member/);
});

it('only the starter can answer; an accept resumes the task to a completed report', async () => {
  const taskId = await startTaskViaTool(2026, 18);
  const gate = await (async () => {
    await waitFor(async () => (await taskStatusOf(taskId)).status === 'input_required', 'size confirmation gate');
    return taskStatusOf(taskId);
  })();
  // The elicitation states the size of the oversized report.
  expect(gate.inputRequests['size-confirm'].params.message).toMatch(/18 months/);
  expect(gate.inputRequests['size-confirm'].method).toBe('elicitation/create');
  expect(gate.inputRequests['size-confirm'].params.mode).toBe('form');
  // A different member of the same company cannot answer for the starter.
  const wrong = await taskCall('tasks/update', { taskId, inputResponses: { 'size-confirm': { action: 'accept', content: { confirm: true } } } }, 'user-b', org);
  expect(wrong.rpc.error).toMatchObject({ code: -32602 });
  // The starter accepts; the Workflow resumes to the admin approval wait.
  const ok = await taskCall('tasks/update', { taskId, inputResponses: { 'size-confirm': { action: 'accept', content: { confirm: true } } } }, 'user-a', org);
  expect(ok.rpc.result).toEqual({ resultType: 'complete' });
  await waitFor(async () => (await toolCall('get_report_status', { runId: taskId })).status === 'waiting', 'approval wait');
  await toolCall('approve_report', { runId: taskId });
  await waitFor(async () => (await taskStatusOf(taskId)).status === 'completed', 'report completion');
  const done = await taskStatusOf(taskId);
  expect(done.resultType).toBe('complete');
  expect(reportToolResult.safeParse(done.result).success).toBe(true);
  expect(done.result.structuredContent.summary.year).toBe(2026);
  expect(done.result.structuredContent.months).toBe(18);
  expect(done.result.structuredContent.summary.orders).toBeGreaterThanOrEqual(0);
  expect((await taskCall('tasks/update', { taskId, inputResponses: { 'size-confirm': null } })).rpc.result).toEqual({ resultType: 'complete' });
});

it.each([
  ['no content', { action: 'accept' }],
  ['string false', { action: 'accept', content: { confirm: 'false' } }],
])('rejects accept with %s without sending an event or resuming', async (_label, answer) => {
  const taskId = await startTaskViaTool(2026, 18);
  await waitFor(async () => (await taskStatusOf(taskId)).status === 'input_required', 'size confirmation gate');
  const instance = await env.SALES_REPORT.get(taskId);
  const sendEvent = vi.fn();
  vi.spyOn(env.SALES_REPORT, 'get').mockResolvedValue({ status: () => instance.status(), sendEvent } as unknown as WorkflowInstance);
  const rejected = await taskCall('tasks/update', { taskId, inputResponses: { 'size-confirm': answer } });
  expect(rejected.rpc.error).toEqual({ code: -32602, message: 'Invalid task params.' });
  expect(sendEvent).not.toHaveBeenCalled();
  expect((await taskStatusOf(taskId)).status).toBe('input_required');
});

it('refuses another company confirmation without sending an event', async () => {
  const taskId = await startTaskViaTool(2026, 18);
  await waitFor(async () => (await taskStatusOf(taskId)).status === 'input_required', 'size confirmation gate');
  const get = vi.spyOn(env.SALES_REPORT, 'get');
  const rejected = await taskCall('tasks/update', { taskId, inputResponses: { 'size-confirm': { action: 'accept', content: { confirm: true } } } }, 'user-a', other);
  expect(rejected.rpc.error).toEqual({ code: -32602, message: 'Task not found.' });
  expect(get).not.toHaveBeenCalled();
});

it.each([
  { action: 'accept', content: { confirm: false } },
  { action: 'decline' },
  { action: 'cancel' },
])('a negative answer at the size gate cancels the task: %j', async answer => {
  const taskId = await startTaskViaTool(2026, 18);
  await waitFor(async () => (await taskStatusOf(taskId)).status === 'input_required', 'size confirmation gate');
  const ok = await taskCall('tasks/update', { taskId, inputResponses: { 'size-confirm': answer } }, 'user-a', org);
  expect(ok.rpc.result).toEqual({ resultType: 'complete' });
  await waitFor(async () => (await taskStatusOf(taskId)).status === 'cancelled', 'task cancellation');
  expect(String((await taskStatusOf(taskId)).statusMessage)).toMatch(/cancel/i);
});

it('fallback tools still start, track and approve a report', async () => {
  const { runId } = await toolCall('start_sales_report', { year: 2026 });
  await waitFor(async () => (await toolCall('get_report_status', { runId })).status === 'waiting', 'approval wait');
  const approval = await toolCall('approve_report', { runId });
  expect(approval.approvalSent).toBe(true);
  await waitFor(async () => (await toolCall('get_report_status', { runId })).status === 'done', 'report completion');
  const done = await toolCall('get_report_status', { runId });
  expect(done.summary.year).toBe(2026);
});

it('generate_sales_report links the TaskStatus widget, served as sandboxed Apps HTML', async () => {
  const bearer = await token('user-a', org);
  const listed = await (await request('tools/list', {}, bearer)).json<{ result: { tools: { name: string; _meta?: { ui?: { resourceUri?: string } } }[] } }>();
  const tool = listed.result.tools.find(t => t.name === 'generate_sales_report');
  expect(tool?._meta?.ui?.resourceUri).toBe('ui://stockroom/task-status.html');
  const resource = await (await request('resources/read', { uri: 'ui://stockroom/task-status.html' }, bearer))
    .json<{ result: { contents: { text: string; mimeType: string; _meta: { ui: { csp: unknown } } }[] } }>();
  const content = resource.result.contents[0];
  expect(content.mimeType).toBe('text/html;profile=mcp-app');
  expect(content.text).toContain('<script>');
  expect(content.text).toContain('Report task');
  expect(content.text).not.toMatch(/<script[^>]+src=|<link[^>]+href=|window\.openai/);
  expect(content._meta.ui.csp).toEqual({ connectDomains: [], resourceDomains: [] });
});
